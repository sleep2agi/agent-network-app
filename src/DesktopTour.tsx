import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { useModalSafePadding } from './safe-area-runtime';
import { colors, radius, themeMode } from './theme';
import { ds } from './ui-scale';
import { Text } from './ui-text';
import type { HubConfig } from './api';
import { currentNetworkRow } from './user-admin';
import { fetchAuthMe } from './user-admin-api';
import { entryTourPosition, isEntryPage, isHubStep, offerDesktopTour, tourCorner, tourPlan, tourSelector, tourText,
  type TargetBox, type TourHubStep, type TourStep } from './desktop-tour';

type TourHub = { cfg: HubConfig; open: (section: TourHubStep) => void };

// Only mounted in the main Tauri WebView, never the phone layout or a detached chat.
export function DesktopTour({ fresh, page, studio, hub }: { fresh: boolean; page: string; studio: boolean; hub: TourHub }) {
  const en = useTranslation().language === 'en';
  const [active, setActive] = useState(false);
  const [hover, setHover] = useState(false);
  const label = en ? 'Quick tour' : '新手指南';
  useEffect(() => {
    setActive(offerDesktopTour(fresh && (page === 'agents' || page === 'picker')));
  }, [fresh, page]);
  return (
    <View style={{ width: ds(40), height: ds(40), marginBottom: ds(4) }}>
      <Pressable testID="desktop-tour-help" accessibilityLabel={label} accessibilityRole="button"
        onPress={() => { setHover(false); setActive(true); }}
        onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
        onFocus={() => setHover(true)} onBlur={() => setHover(false)}
        style={{ flex: 1, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', backgroundColor: hover ? colors.railHover : 'transparent' }}>
        <Ionicons name="help-circle-outline" size={22} color={studio ? '#b0bdcd' : colors.textSecondary} />
      </Pressable>
      {hover && !active && (
        <View pointerEvents="none" style={{ position: 'absolute', left: ds(48), top: 6, borderRadius: radius.item, backgroundColor: colors.railTooltipBg, paddingHorizontal: 10, paddingVertical: 6 }}>
          <Text numberOfLines={1} style={{ color: colors.railTooltipText, fontSize: 13 }}>{label}</Text>
        </View>
      )}
      {active && <TourOverlay page={page} en={en} hub={hub} close={() => setActive(false)} />}
    </View>
  );
}

function targetBox(id: TourStep): TargetBox | null {
  // A chat has only the Server rail button. Prefer the actual subsection
  // when the sidebar is present. With a customized rail the help button
  // remains a valid launch point. Never navigate just to show a highlight.
  const box = visibleBox(tourSelector(id), id);
  if (box || !isHubStep(id)) return box;
  return visibleBox('[data-testid="desktop-rail-server"]', id) ?? visibleBox('[data-testid="desktop-tour-help"]', id);
}

function visibleBox(selector: string, id: TourStep): TargetBox | null {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node || node.closest('[aria-hidden="true"]') || getComputedStyle(node).visibility === 'hidden') return null;
  const r = node.getBoundingClientRect();
  if (!r.width || !r.height || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return null;
  // The model button has a larger hit area than its pill. Avoid painting over the draft.
  const pad = id === 'model' ? -2 : Math.min(5, r.top - 2, r.left - 2);
  return { left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
}

const hubLabels = {
  providers: ['模型服务商', 'Model providers'],
  tokens: ['密钥库', 'Key vault'],
  env: ['密钥授权', 'Grant keys'],
} as const;

function HubGuide({ hub, step, en, close }: { hub: TourHub; step: TourHubStep; en: boolean; close: () => void }) {
  const { cfg } = hub;
  const [access, setAccess] = useState<{ scope: HubConfig; owner: boolean }>();
  useEffect(() => {
    let live = true;
    if (cfg.networkId) {
      void fetchAuthMe(cfg).then(me => {
        if (live) setAccess({ scope: cfg, owner: currentNetworkRow(me, cfg.networkId)?.member_role === 'owner' });
      }).catch(() => { if (live) setAccess({ scope: cfg, owner: false }); });
    }
    return () => { live = false; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId]);

  const current = access && access.scope.serverUrl === cfg.serverUrl && access.scope.networkId === cfg.networkId
    && access.scope.token === cfg.token;
  const pages: TourHubStep[] = step === 'tokens' ? ['tokens', 'env'] : [step];
  const lang = en ? 1 : 0;
  return (
    <div data-testid="tour-hub-info" style={{ display: 'grid', gap: 9, marginTop: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 550 }}>
        {en ? 'Server' : '服务器'} › Hub › {hubLabels[step][lang]}
      </div>
      {!current && cfg.networkId ? (
        <div style={{ fontSize: 13 }}>{en ? 'Checking your network role…' : '正在确认当前网络权限…'}</div>
      ) : current && access.owner ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {pages.map(page => (
            <button key={page} className="topic" data-testid={'tour-open-' + page}
              onClick={() => { close(); hub.open(page); }}>
              {en ? 'Open ' : '打开'}{hubLabels[page][lang]} →
            </button>
          ))}
        </div>
      ) : (
        <div data-testid="tour-owner-hint" style={{ fontSize: 13, lineHeight: 1.6 }}>
          {step === 'providers'
            ? (en ? 'Ask the network owner to add a provider or grant access to an existing agent.' : '需要接入新服务时，请联系网络所有者。已有可用节点可以直接聊。')
            : (en ? 'Tell the network owner which service and agent you need. Share the names only.' : '请把服务名和节点名告诉网络所有者，由对方授权。只发名称即可。')}
        </div>
      )}
    </div>
  );
}

export function TourOverlay({ page, en, close, hub }: { page: string; en: boolean; close: () => void; hub?: TourHub }) {
  const safe = useModalSafePadding('fullScreen');
  const [current, setCurrent] = useState<TourStep>();
  const [layout, setLayout] = useState<{ steps: TourStep[]; box: TargetBox }>();
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [corner, setCorner] = useState({ top: false, left: false });
  const steps = layout?.steps ?? [];
  const index = current ? Math.max(0, steps.indexOf(current)) : 0;
  const id = steps[index];
  const dark = themeMode() === 'dark';
  const hasHub = !!hub;

  // The list, host picker and composer all load asynchronously. Observe the shell,
  // not the modal portal, so drawing the highlight doesn't trigger another pass.
  useLayoutEffect(() => {
    const rootId = isEntryPage(page) ? (page === 'welcome' ? 'first-run-local-hub' : 'login-screen') : 'desktop-shell';
    const shell = document.querySelector(`[data-testid="${rootId}"]`);
    if (!shell) return;
    let frame = 0;
    let last = '';
    const measure = () => {
      frame = 0;
      const boxes = new Map<TourStep, TargetBox | null>();
      const available = tourPlan(page, key => {
        if (isHubStep(key) && !hasHub) return false;
        if (!boxes.has(key)) boxes.set(key, targetBox(key));
        return !!boxes.get(key);
      });
      const selected = current && available.includes(current) ? current : available[0];
      const box = boxes.get(selected);
      const signature = JSON.stringify([available, box, innerWidth, innerHeight]);
      if (signature === last) return;
      last = signature;
      setLayout(box ? { steps: available, box } : undefined);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const observer = new MutationObserver(schedule);
    observer.observe(shell, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] });
    const resize = new ResizeObserver(schedule);
    resize.observe(shell);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    measure();
    return () => {
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      cancelAnimationFrame(frame);
    };
  }, [page, current, hasHub]);

  useLayoutEffect(() => {
    if (!layout || !card.current || isEntryPage(page)) return;
    setCorner(tourCorner(layout.box, innerWidth, innerHeight, card.current.offsetWidth, card.current.offsetHeight));
  }, [layout, en, id]);
  useEffect(() => { next.current?.focus({ preventScroll: true }); }, [id]);

  const advance = () => index + 1 < steps.length ? setCurrent(steps[index + 1]) : close();
  const back = () => { if (index > 0) setCurrent(steps[index - 1]); };
  useEffect(() => {
    // A resized or scrolled form may have no visible target. Leave its arrow keys alone.
    if (!layout || !id) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (event.key === 'Escape') close();
        else if (event.key === 'ArrowRight') advance();
        else back();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!layout || !id) return null;
  const { title, body } = tourText(id, en);
  const last = index === steps.length - 1;
  const entry = isEntryPage(page);
  const accent = dark ? '#f2b777' : '#c67835';
  const muted = dark ? '#b5bbc6' : '#5c636d';
  const line = dark ? '#434853' : '#e6e7e9';
  return (
    <Modal visible transparent animationType="none" onRequestClose={close} accessibilityLabel={title}>
      <div data-testid="desktop-tour" style={{ position: 'fixed', inset: 0, overflow: 'hidden', fontFamily: 'system-ui, sans-serif' }}>
        <style>{`
          .anet-tour button { font: inherit; font-size: 13px; font-weight: 550; border: none; cursor: pointer;
            padding: 0 12px; height: 36px; color: ${muted}; background: transparent; border-radius: ${radius.control}px; }
          .anet-tour button:hover { background: ${line}; }
          .anet-tour button:focus-visible { outline: 2px solid ${accent}; outline-offset: 3px; }
          .anet-tour button.primary { min-width: 82px; color: ${dark ? '#17191e' : '#fff'}; background: ${dark ? '#f4f5f6' : '#20242b'}; }
          .anet-tour button.primary:hover { opacity: .88; }
          .anet-tour button.topic { background: ${dark ? '#303640' : '#f1f3f6'}; color: inherit; }
          .anet-tour button.topic:hover { background: ${line}; }
          @media (prefers-reduced-motion: no-preference) {
            .anet-tour-spot { transition: top .2s ease, left .2s ease, width .2s ease, height .2s ease; }
          }
        `}</style>
        <div aria-hidden className="anet-tour-spot" data-testid="desktop-tour-spot" data-step={id}
          style={{ position: 'absolute', ...layout.box, borderRadius: radius.control,
            boxShadow: `0 0 0 2px ${accent}, 0 0 0 9999px rgba(10,14,23,${dark ? '.67' : '.46'})` }} />
        <div className="anet-tour" ref={card} data-testid="desktop-tour-card" style={{
          position: 'absolute', display: 'flex', flexDirection: 'column', overflow: 'hidden',
          ...(entry ? entryTourPosition(layout.box, innerWidth, innerHeight, {
            top: safe.paddingTop, right: safe.paddingRight, bottom: safe.paddingBottom, left: safe.paddingLeft,
          }) : {
            [corner.top ? 'top' : 'bottom']: 20 + (corner.top ? safe.paddingTop : safe.paddingBottom),
            [corner.left ? 'left' : 'right']: 20 + (corner.left ? safe.paddingLeft : safe.paddingRight),
            width: corner.left ? Math.min(388, layout.box.left - safe.paddingLeft - 32) : 388,
            maxWidth: `calc(100vw - ${40 + safe.paddingLeft + safe.paddingRight}px)`,
            maxHeight: `calc(100vh - ${40 + safe.paddingTop + safe.paddingBottom}px)`,
          }),
          boxSizing: 'border-box', borderRadius: radius.surface, background: dark ? '#21252d' : '#fff', color: dark ? '#f6f7fa' : '#191d23',
          border: '1px solid ' + (dark ? '#484d57' : '#fff'), boxShadow: '0 16px 52px rgba(10,14,24,.24)',
        }}>
          <div style={{ height: 6, flexShrink: 0, background: 'linear-gradient(100deg,#f4c276,#e7a361 54%,#c48c70)' }} />
          <div key={id} aria-live="polite" aria-atomic style={{ padding: '18px 23px 15px', minHeight: 0, overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <div style={{ flex: 1, color: muted, fontSize: 12, fontWeight: 600 }}>
                {en ? `Step ${index + 1} of ${steps.length}` : `第 ${index + 1} / ${steps.length} 步`}
                <div style={{ display: 'flex', gap: 6, marginTop: 9 }}>
                  {steps.map((key, i) => <span key={key} style={{ height: 4, borderRadius: radius.pill, flex: 1, background: i <= index ? accent : line }} />)}
                </div>
              </div>
              <div aria-hidden style={{ fontSize: 33, fontWeight: 750, lineHeight: 1, color: line }}>{String(index + 1).padStart(2, '0')}</div>
            </div>
            <h2 style={{ fontSize: 20, lineHeight: 1.35, margin: '16px 0 7px' }}>{title}</h2>
            <div style={{ fontSize: 14, lineHeight: 1.65, color: muted }}>{body}</div>
            {isHubStep(id) && hub ? <HubGuide hub={hub} step={id} en={en} close={close} />
              : index === 0 && steps.includes('providers') && steps.includes('tokens') ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 14 }}>
                  <span style={{ color: muted, fontSize: 12 }}>{en ? 'Jump to' : '直接了解'}</span>
                  <button className="topic" data-testid="tour-jump-provider" onClick={() => setCurrent('providers')}>Provider</button>
                  <button className="topic" data-testid="tour-jump-keys" onClick={() => setCurrent('tokens')}>{en ? 'API keys' : '密钥'}</button>
                </div>
              ) : !entry && <div style={{ fontSize: 12, color: muted, marginTop: 17 }}>
              {page === 'agents' && id === 'open'
                ? (en ? 'In a chat, use ? at the bottom left for model and message tips.' : '进入对话后，点左下角「?」了解怎么选模型、发消息。')
                : (en ? 'Replay with the ? button at the bottom left.' : '点左下角的「?」可重新查看当前页面的指南。')}
            </div>}
          </div>
          <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 8, borderTop: '1px solid ' + line, padding: '13px 20px 13px 12px' }}>
            <button data-testid="tour-skip" onClick={close} style={{ marginRight: 'auto' }}>{en ? 'Skip tour' : '跳过引导'}</button>
            {index > 0 && <button data-testid="tour-back" onClick={back}>{en ? 'Back' : '上一步'}</button>}
            <button className="primary" ref={next} data-testid="tour-next" onClick={advance}>
              {last ? (en ? 'Done' : '完成') : (en ? 'Next' : '下一步')}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
