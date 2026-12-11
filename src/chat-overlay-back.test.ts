// ck-style (self-executing; run by scripts/run-tests.mjs). Android back / edge
// swipe must close whatever overlay is on top of the chat before it leaves the chat.
//
// 2026-09-26 owner report: 「打开一个图片之后，之前那个返回手势是没有」. The image
// preview was `<Modal visible={!!viewerUri} transparent animationType="fade">` with
// no onRequestClose. RN's Android Modal is a Dialog whose OnBackPressedCallback
// consumes back and only forwards it as onRequestClose — without that prop, back
// does nothing and a BackHandler subscription never sees it either. (Same prop is
// how react-native-web routes Esc, so the desktop Esc was dead too.)
//
// Two layers, checked separately (CLAUDE.md ⑤):
//   collect — every `<Modal` under src/, recursively, parsed as a JSX tag;
//   judge   — each has a non-empty onRequestClose, and the chat overlays' handlers
//             actually clear the state that shows them.
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

let ck = 0;
const check = (cond: boolean, msg: string) => { assert.ok(cond, msg); ck++; };

/** Every `<Modal …>` opening tag, brace-aware (`=>` inside `{}` is not the end). */
export function modalTags(src: string): string[] {
  const out: string[] = [];
  const re = /<Modal\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 0;
    let i = m.index + 1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}
const closeHandler = (tag: string): string | null => {
  const m = /onRequestClose=\{/.exec(tag);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < tag.length && depth > 0; i++) {
    if (tag[i] === '{') depth++;
    else if (tag[i] === '}') depth--;
  }
  return tag.slice(start, i - 1).trim();
};
const isNoop = (h: string) => /^\(\)\s*=>\s*(\{\s*\}|undefined|null)$/.test(h) || h === 'undefined';

// ── judge self-test: feed it known positives/negatives first ──────────────
{
  const bad = modalTags('<Modal visible={!!x} transparent animationType="fade">\n<View/></Modal>');
  check(bad.length === 1 && closeHandler(bad[0]) === null, 'self-test: the pre-fix image preview tag is flagged (no onRequestClose)');
  const arrow = modalTags('<Modal visible={a && b > 0} onRequestClose={() => { if (x > 1) close(); }}>');
  check(arrow.length === 1 && closeHandler(arrow[0]) === '() => { if (x > 1) close(); }', 'self-test: `>` inside braces does not end the tag');
  const noop = modalTags('<Modal visible onRequestClose={() => {}}>');
  check(isNoop(closeHandler(noop[0])!), 'self-test: an empty handler counts as missing');
  check(modalTags('<ModalHeader>').length === 0, 'self-test: <ModalHeader> is not a Modal');
}

// ── collect: all .tsx under src/, recursively ──────────────────────────────
const srcDir = fileURLToPath(new URL('.', import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap(e => {
  const p = join(dir, e);
  if (statSync(p).isDirectory()) return e === 'node_modules' ? [] : walk(p);
  return e.endsWith('.tsx') ? [p] : [];
});
const files = walk(srcDir);
const rel = (p: string) => p.slice(srcDir.length).replace(/\\/g, '/'); // POSIX, so Windows checkouts match the same keys
const tagsByFile = new Map<string, string[]>();
for (const f of files) {
  const tags = modalTags(readFileSync(f, 'utf8'));
  if (tags.length) tagsByFile.set(rel(f), tags);
}
const total = [...tagsByFile.values()].reduce((n, t) => n + t.length, 0);
check(total >= 15, `collect: found ${total} <Modal> tags (a scope regression would make this pass at 0)`);
for (const f of ['ChatScreen.tsx', 'ImageViewer.tsx', 'MessageSelectOverlay.tsx', 'SideThreadDrawer.tsx', 'NodeRulesSection.tsx', 'ComposerRowParts.tsx']) {
  check(tagsByFile.has(f), `collect: chat overlay file ${f} is in the scanned set`);
}

// Every `<Modal>` under src/ must answer back/close (DesktopUpdatePrompt gained
// its close button + onRequestClose in #6101, so no Modal is exempt anymore).
const ALLOW_NO_CLOSE = new Set<string>();
for (const f of ALLOW_NO_CLOSE) check(tagsByFile.has(f), `allowlist entry ${f} still has a Modal (stale allowlist otherwise)`);

// ── judge: every Modal answers back ────────────────────────────────────────
for (const [f, tags] of tagsByFile) {
  if (ALLOW_NO_CLOSE.has(f)) continue;
  tags.forEach((tag, i) => {
    const h = closeHandler(tag);
    check(!!h && !isNoop(h), `${f} Modal #${i + 1} has a real onRequestClose (Android back): ${tag.slice(0, 80).replace(/\s+/g, ' ')}`);
  });
}

// ── judge: chat overlays close the right thing ─────────────────────────────
const read = (f: string) => readFileSync(join(srcDir, f), 'utf8').replace(/\r\n?/g, '\n');
const chat = read('ChatScreen.tsx');
const chatTags = tagsByFile.get('ChatScreen.tsx')!;
const handlerFor = (visibleNeedle: string) => {
  const tag = chatTags.find(t => t.includes(visibleNeedle));
  assert.ok(tag, `ChatScreen Modal with ${visibleNeedle} exists`);
  return closeHandler(tag!) ?? '';
};
// 聊天信息 (ChatInfoPanel.tsx): phone page is a Modal closed by back; the drawer is inline and
// answers Android back (two-pane) / Esc itself while open.
const infoPanel = read('ChatInfoPanel.tsx');
const infoTags = modalTags(infoPanel);
check(infoTags.length === 1 && closeHandler(infoTags[0]) === 'onClose', '聊天信息 page: onRequestClose={onClose}');
check(/<ChatInfoPanel[\s\S]*?onClose=\{\(\) => setInfoOpen\(false\)\}/.test(chat), 'ChatScreen: 聊天信息 onClose clears infoOpen');
check(/if \(!visible \|\| !drawer\) return;\s*if \(Platform\.OS === 'android'\) \{\s*const sub = BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{ onCloseRef\.current\(\); return true; \}\);\s*return \(\) => sub\.remove\(\);/.test(infoPanel), '聊天信息 drawer (inline): Android back closes it first, unsubscribes on close');
check(/e\.key === 'Escape'\) \{ e\.preventDefault\(\); onCloseRef\.current\(\);/.test(infoPanel), '聊天信息 drawer: Esc closes it');
check(/setMenuFor\(null\)/.test(handlerFor('!!menuFor')), 'long-press menu: back closes it');
check(/setExpandFor\(null\)/.test(handlerFor('!!expandFor')), '放大阅读: back closes it');
check(/setForwardFor\(null\)/.test(handlerFor('!!forwardFor')), '转发 picker: back closes it');
// (desktop + popover removed in 0.2.124: desktop ＋ opens the system file picker directly — nothing to close.)

// Image preview — the reported bug.
const viewer = read('ImageViewer.tsx');
const viewerTags = modalTags(viewer);
check(viewerTags.length === 1 && closeHandler(viewerTags[0]) === 'onClose', 'image preview Modal: onRequestClose={onClose}');
check(/<ImageViewer\b[^>]*onClose=\{\(\) => setViewer\(null\)\}/.test(chat), 'ChatScreen: preview onClose clears the viewer state');
check(!/<Modal visible=\{!!viewerUri\}/.test(chat), 'the old inline preview Modal is gone');
check(/visible=\{visible\}/.test(viewerTags[0]) && /const visible = !!state && count > 0/.test(viewer), 'preview visibility follows the state ChatScreen clears');

// 就地选区(全屏选择页已删)。返回键关掉浮层,并清掉选中的那条。
const selectTags = modalTags(read('MessageSelectOverlay.tsx'));
check(selectTags.length === 1 && closeHandler(selectTags[0]) === 'onClose', '就地选区: onRequestClose={onClose}');
check(/<MessageSelectOverlay[\s\S]*?onClose=\{\(\) => setSelectFor\(null\)\}/.test(chat), 'ChatScreen: 选区层 onClose clears selectFor');

// Side drawer (BTW).
const drawer = read('SideThreadDrawer.tsx');
const drawerTags = modalTags(drawer);
check(drawerTags.length === 1 && closeHandler(drawerTags[0]) === 'closeDrawer', 'side drawer: onRequestClose={closeDrawer}');
check(/const closeDrawer = useCallback\(\(\) => \{\s*setVisible\(false\)/.test(drawer), 'closeDrawer hides the drawer');

// ⤢ fullscreen message editor (composer-row-layout.ts): back closes it, the draft stays.
const editorTags = modalTags(read('ComposerRowParts.tsx'));
check(editorTags.length === 1 && closeHandler(editorTags[0]) === 'onClose', 'fullscreen message editor: onRequestClose={onClose}');
check(/<ComposerFullscreenEditor[\s\S]*?onClose=\{\(\) => fullEditorEvent\('back'\)\}/.test(chat), 'ChatScreen: editor onClose → fullEditorEvent(back) (closes it)');

// Fullscreen rules editor.
const rulesTags = modalTags(read('NodeRulesSection.tsx'));
check(rulesTags.length >= 1 && rulesTags.every(t => closeHandler(t) === 'onClose'), 'fullscreen rules: onRequestClose={onClose}');

// Inline (non-Modal) overlays: a BackHandler subscription while open that consumes back.
check(/if \(!plusMenuOpen \|\| desktop \|\| Platform\.OS !== 'android'\) return;\s*const sub = BackHandler\.addEventListener\('hardwareBackPress', \(\) => plusEvent\('back'\)\);\s*return \(\) => sub\.remove\(\);/.test(chat), '+ panel (inline): back closes it first, unsubscribes on close');
check(/if \(!searchOpen \|\| Platform\.OS !== 'android'\) return;\s*const sub = BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{ closeSearch\(\); return true; \}\);\s*return \(\) => sub\.remove\(\);/.test(chat), 'search bar (inline): back closes it first, unsubscribes on close');

// Desktop update prompt (#6101): closable via ×, onRequestClose, and Esc unless downloading/installing.
const desktopUpdate = read('DesktopUpdatePrompt.tsx');
const desktopUpdateTags = modalTags(desktopUpdate);
check(desktopUpdateTags.length === 1 && closeHandler(desktopUpdateTags[0]) === 'handleClose', 'desktop update prompt: onRequestClose={handleClose}');
check(/const canClose = !installing && update\.kind !== 'downloading';/.test(desktopUpdate), 'desktop update prompt: blocks close while installing or downloading');
check(/const handleClose = \(\) => \{\s*if \(!canClose\) return;\s*dismissDesktopUpdatePrompt\(\);\s*\};/.test(desktopUpdate), 'desktop update prompt: handleClose dismisses when closable');
check(/listenEscapeClose\(\(\) => \{\s*if \(canClose\) dismissDesktopUpdatePrompt\(\);\s*\}\)/.test(desktopUpdate), 'desktop update prompt: Esc closes via listenEscapeClose when closable');

// Desktop keys on the preview: arrows via the model; Esc through onRequestClose (RNW).
check(/viewerKeyAction\(event\.key\)/.test(viewer) && /action === 'prev' \|\| action === 'next'/.test(viewer), 'preview: ←/→ handled via viewerKeyAction');

console.log(`chat overlay back: ${ck}/${ck} checks passed`);
