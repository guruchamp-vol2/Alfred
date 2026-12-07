// Dictation anywhere: while it's on, what they say with the talk keys is typed into the app in front instead of
// going to Alfred. Spoken punctuation becomes the mark ("comma", "full stop", "new line"), and saying "stop
// dictation" ends it. Plain text work, tested in test/study.test.mjs.

const MARKS = [
  [/\s*\b(?:full stop|period)\b/gi, '.'], [/\s*\bcomma\b/gi, ','], [/\s*\bquestion mark\b/gi, '?'], [/\s*\bexclamation (?:mark|point)\b/gi, '!'],
  [/\s*\bcolon\b/gi, ':'], [/\s*\bsemicolon\b/gi, ';'], [/\s*\bnew paragraph\b\s*/gi, '\n\n'], [/\s*\bnew line\b\s*/gi, '\n'],
  [/\bopen (?:bracket|paren(?:thesis)?)\s*/gi, '('], [/\s*\bclose (?:bracket|paren(?:thesis)?)\b/gi, ')'], [/\s*\bdash\b\s*/gi, ' - '],
  [/\bopen quote\s*/gi, '"'], [/\s*\bclose quote\b/gi, '"'],
];
/** Spoken words → typed text: punctuation said as words turned into marks, a capital after a full stop. */
export function dictationText(said) {
  let t = String(said ?? '').trim();
  for (const [re, mark] of MARKS) t = t.replace(re, mark);
  // The recogniser's own end-of-sentence full stop is dropped when it's followed by our mark ("hello. comma").
  t = t.replace(/\.([,?!:;])/g, '$1').replace(/([.?!])\s*([a-z])/g, (_, p, c) => `${p} ${c.toUpperCase()}`).replace(/\n\s+/g, '\n').replace(/ {2,}/g, ' ');
  return t;
}
/** "stop dictation", "end dictation", "dictation off", "stop typing" */
export const stopsDictation = (said) => /^\s*(?:stop|end|finish|quit)\s+(?:the\s+)?(?:dictation|dictating|typing)\b|^\s*dictation\s+off\b/i.test(String(said ?? ''));
/** What gets typed for a take, with a space after so the next take doesn't run on. */
export const dictationChunk = (said) => { const t = dictationText(said); return t ? (/\n$/.test(t) ? t : `${t} `) : ''; };
