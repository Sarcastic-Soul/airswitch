// Board pages. Each row is scanned as a group, then its cells one by one.
// Actions:
//   say    speak now, leave the message alone (quick replies)
//   add    add words to the message
//   char   add one letter or mark (letter board)
//   word   complete the current word with a suggestion (filled in at render time)
//   speak / delete / clear / page / pause / stop   controls

const say = (label) => ({ label, action: { type: 'say', text: label } });
const add = (label, text = label) => ({ label, action: { type: 'add', text } });
const ch = (c, label = c) => ({ label, action: { type: 'char', ch: c } });

export const PHRASES = [
  [say('Yes'), say('No'), say('Wait'), say('Thank you')],
  [add('I would like'), add('water'), add('some tea'), add('to rest')],
  [add('I am'), add('too warm'), add('too cold'), add('uncomfortable')],
  [add('Please'), add('call someone'), add('turn on the light'), add('open the window')],
];

export const LETTERS = [
  'ETAOIN'.split('').map((c) => ch(c)),
  'SHRDLU'.split('').map((c) => ch(c)),
  'CMWFGY'.split('').map((c) => ch(c)),
  'PBVKJXQZ'.split('').map((c) => ch(c)),
  [ch(' ', 'space'), ch('.'), ch('?'), ch("'")],
];

/**
 * Controls row, shared by both pages. Destructive ones ask for a second breath.
 * @param {'phrases' | 'letters'} page
 * @param {boolean} [camera=true]
 */
export function controls(page, camera = true) {
  return [
    { label: 'Speak', icon: 'ph-speaker-high', action: { type: 'speak' } },
    { label: page === 'letters' ? 'Delete letter' : 'Delete', icon: 'ph-backspace', action: { type: 'delete' } },
    { label: 'Clear', icon: 'ph-eraser', action: { type: 'clear', confirm: true } },
    page === 'letters'
      ? { label: 'Phrases', icon: 'ph-chat-text', action: { type: 'page', page: 'phrases' } }
      : { label: 'Letters', icon: 'ph-text-aa', action: { type: 'page', page: 'letters' } },
    { label: 'Pause', icon: 'ph-pause', action: { type: 'pause' } },
    camera
      ? { label: 'Stop camera', icon: 'ph-video-camera-slash', action: { type: 'stop', confirm: true } }
      : { label: 'Stop', icon: 'ph-stop', action: { type: 'stop', confirm: true } },
  ];
}

/**
 * Rows for a page. The letter page starts with a row of word suggestions.
 * @param {'phrases' | 'letters'} page
 * @param {string[]} suggestions
 * @param {boolean} [camera=true]
 */
export function rowsFor(page, suggestions = [], camera = true) {
  const body =
    page === 'letters'
      ? [
          Array.from({ length: 4 }, (_, i) => {
            const w = suggestions[i];
            return w ? { label: w, action: { type: 'word', word: w } } : { label: '', action: { type: 'none' } };
          }),
          ...LETTERS,
        ]
      : PHRASES;
  return [...body, controls(page, camera)];
}
