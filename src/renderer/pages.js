// Board pages. Each row is scanned as a group, then its cells one by one.
// Actions:
//   say    speak now, leave the message alone (quick replies, whole requests)
//   chime  play an attention sound (to call someone over; not an emergency call)
//   add    add words to the message
//   char   add one letter or mark (letter board)
//   word   complete the current word with a suggestion (filled in at render time)
//   speak / undo / clear / page / pause / stop   controls

const say = (label, text = label) => ({ label, action: { type: 'say', text } });
const add = (label, text = label) => ({ label, action: { type: 'add', text } });
const ch = (c, label = c) => ({ label, action: { type: 'char', ch: c } });

// Phrases page. Whole sentences come first: open the row, pick, and it is said, in
// two breaths. Building "I would like" + "water" + Speak takes about six.
// Rows 1-2 speak at once; rows 3-4 build a message.
export const PHRASES = [
  [say('Yes'), say('No'), say('One moment', 'One moment, I am typing.'), say('Thank you'), say('Not that', 'Not that, sorry.')],
  [
    { label: 'Get attention', icon: 'ph-bell-simple-ringing', action: { type: 'chime' } },
    say('Please come here', 'Please come here.'),
    say('I am too warm', 'I am too warm.'),
    say('I am too cold', 'I am too cold.'),
    say('Please move me', 'Please move me.'),
  ],
  [add('I would like'), add('I do not want'), add('Please'), add('Can you'), add('I am')],
  [add('water'), add('some tea'), add('to rest'), add('turn on the light'), add('open the window')],
];

/** Rows on this page that speak as soon as they are picked. */
export const speaksAtOnce = (row) => row.length > 0 && row.every((i) => ['say', 'chime'].includes(i.action.type));

export const LETTERS = [
  'ETAOIN'.split('').map((c) => ch(c)),
  'SHRDLU'.split('').map((c) => ch(c)),
  'CMWFGY'.split('').map((c) => ch(c)),
  'PBVKJXQZ'.split('').map((c) => ch(c)),
  [ch(' ', 'space'), ch('.'), ch('?'), ch("'")],
];

/**
 * Controls row, shared by both pages. Destructive ones ask for a second breath.
 * Undo takes back the last change to the message (a word, a letter, even Clear).
 * @param {'phrases' | 'letters'} page
 * @param {boolean} [camera=true]
 */
export function controls(page, camera = true) {
  return [
    { label: 'Speak', icon: 'ph-speaker-high', action: { type: 'speak' } },
    { label: 'Undo', icon: 'ph-arrow-counter-clockwise', action: { type: 'undo' } },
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
