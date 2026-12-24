// Release-body budget for `.github/workflows/release-desktop-auto-update.yml`.
//
// Why: the workflow's `releaseBody` block *is* the user-facing update note — tauri-action
// copies it into latest.json `notes` and the in-app updater renders it. Every release
// prepends a section and nothing ever removes the old ones, so the block grows forever.
// GitHub rejects a release body over 125,000 characters, which would break publishing
// outright at some point in the next few releases.
//
// Keeping the newest sections inside a fixed budget preserves what users actually read
// and returns the full older sections for the offline changelog.

export const RELEASE_BODY_BUDGET = 80_000;

const HEADING = /^What's new in\s+v?(\d+\.\d+\.\d+)\s*:\s*$/;

/** Split a releaseBody text into leading preamble and per-version sections (newest first). */
export function splitReleaseBody(text) {
  const lines = text.split('\n');
  const preamble = [];
  const sections = [];
  for (const line of lines) {
    if (HEADING.test(line.trim())) sections.push({ version: line.trim(), lines: [line] });
    else if (sections.length) sections[sections.length - 1].lines.push(line);
    else preamble.push(line);
  }
  // Trailing blank lines belong to the last section; keep them out of the accounting.
  return { preamble, sections: sections.map(s => ({ ...s, lines: s.lines })) };
}

/**
 * Drop the oldest "What's new in x.y.z:" sections until the body fits the budget.
 * Returns the rewritten workflow text and what was dropped.
 */
export function trimReleaseBody(source, budget = RELEASE_BODY_BUDGET) {
  // A Windows checkout hands us CRLF; parse on LF and restore the original endings so a
  // trim never rewrites the whole file's line endings.
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const workflowText = source.replace(/\r\n/g, '\n');
  const open = /^([ \t]*)releaseBody:[ \t]*[|>][-+]?[ \t]*$/m.exec(workflowText);
  if (!open) throw new Error('releaseBody block not found');
  const keyIndent = open[1].length;
  const afterKey = open.index + open[0].length + 1; // skip the newline after the key

  const rest = workflowText.slice(afterKey);
  const restLines = rest.split('\n');
  let end = 0;
  for (let i = 0; i < restLines.length; i++) {
    const line = restLines[i];
    if (line.trim() === '') { end = i + 1; continue; }
    if (/^[ \t]*/.exec(line)[0].length <= keyIndent) break;
    end = i + 1;
  }
  const blockLines = restLines.slice(0, end);
  const tail = restLines.slice(end).join('\n');

  // De-indent uniformly so the accounting matches what users/tests see.
  const contentIndent = Math.min(
    ...blockLines.filter(l => l.trim()).map(l => /^[ \t]*/.exec(l)[0].length),
  );
  const dedented = blockLines.map(l => (l.trim() ? l.slice(contentIndent) : '')).join('\n');
  const { preamble, sections } = splitReleaseBody(dedented);

  const preambleText = preamble.join('\n').replace(/\s+$/, '');
  const kept = [];
  let used = preambleText.length;
  for (const section of sections) {
    const text = section.lines.join('\n').replace(/\s+$/, '');
    const cost = text.length + 2;
    if (kept.length && used + cost > budget) break;
    kept.push(text);
    used += cost;
  }
  const archived = sections.slice(kept.length);
  const dropped = archived.map(s => s.version.trim());
  if (!dropped.length) return { text: source, dropped, archived };

  const body = [preambleText, ...kept].filter(Boolean).join('\n\n').replace(/\s+$/, '');
  const reindented = body.split('\n').map(l => (l ? ' '.repeat(contentIndent) + l : '')).join('\n');
  const text = workflowText.slice(0, afterKey) + reindented + '\n' + tail;
  return { text: eol === '\n' ? text : text.replace(/\n/g, eol), dropped, archived };
}

/** Older than the current release body, newer than the existing archive. */
export function prependReleaseArchive(archive, archived) {
  if (!archived.length) return archive;
  const eol = archive.includes('\r\n') ? '\r\n' : '\n';
  const { preamble, sections } = splitReleaseBody(archive);
  if (!sections.length) throw new Error('No release headings in changelog archive');
  const seen = new Set(sections.map(s => HEADING.exec(s.version)[1]));
  const notes = archived.map(section => {
    const version = HEADING.exec(section.version)[1];
    if (seen.has(version)) throw new Error(`Duplicate changelog version ${version}`);
    seen.add(version);
    return section.lines.join(eol).trimEnd();
  });
  const start = preamble.reduce((offset, line) => offset + line.length + 1, 0);
  return archive.slice(0, start) + notes.join(eol + eol) + eol + eol + archive.slice(start);
}
