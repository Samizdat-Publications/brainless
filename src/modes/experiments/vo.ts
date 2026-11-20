// The PI's voice memo lines (docs/VO_SCRIPT.md), shown as microcassette transcripts until the
// ElevenLabs recordings exist. Parses "### [ID] Title" sections; stage directions in parentheses
// are dropped from the transcript.
export interface VoLine { id: string; title: string; text: string }

export function parseVoScript(md: string): Map<string, VoLine> {
  const out = new Map<string, VoLine>();
  const re = /^### \[([A-Z0-9-]+)\]\s*(.*)$/gm;
  const heads: { id: string; title: string; start: number }[] = [];
  for (let m = re.exec(md); m; m = re.exec(md)) heads.push({ id: m[1]!, title: m[2]!.trim(), start: m.index + m[0].length });
  heads.forEach((h, i) => {
    let body = md.slice(h.start, i + 1 < heads.length ? md.lastIndexOf('###', heads[i + 1]!.start) : md.length);
    const cut = body.search(/^(---|## )/m);
    if (cut >= 0) body = body.slice(0, cut);
    const text = body.replace(/\([^)]*\)/g, ' ').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
    out.set(h.id, { id: h.id, title: h.title, text });
  });
  return out;
}

/** Spoken length at about 150 words a minute, in seconds. */
export function spokenSeconds(text: string): number {
  return Math.round((text.split(/\s+/).filter(Boolean).length / 150) * 60);
}
