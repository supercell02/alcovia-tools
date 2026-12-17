export type Faq = {
  faq_id: string
  question: string
  answer: string
  updated_at: string
  audience: string
}

const STOP_WORDS = new Set(
  `a about am an and any are as at be been but by can could did do does for from get give
  got had has have he her here him his how i if in is it its just kid know like many me much my of
  on or our please policy she should so some tell than that the their them then there
  they this to us want was we were what when where which who will with would you your child
  daughter son happen`.split(/\s+/),
)

// Words families use, mapped to the word the FAQ uses.
const SYNONYMS: Record<string, string> = {
  postpone: 'reschedule',
  move: 'reschedule',
  shift: 'reschedule',
  money: 'refund',
  holiday: 'break',
  vacation: 'break',
  christmas: 'winter',
  brother: 'sibling',
  sister: 'sibling',
  meeting: 'session',
  college: 'university',
  duration: 'long',
  pay: 'payment',
  upi: 'payment',
  touch: 'contact',
  reach: 'contact',
  switch: 'change',
  privacy: 'protected',
  private: 'protected',
  program: 'programme',
  alcovia: 'programme',
  age: 'aged',
}

/** Crude stemming, enough to match "sessions" with "session" and "paused" with "pause". */
function stem(word: string): string {
  return word.length > 3 ? word.replace(/(ing|ed|es|s|e)$/, '') : word
}

const SYNONYM_STEMS = new Map(Object.entries(SYNONYMS).map(([from, to]) => [stem(from), stem(to)]))

function tokens(text: string): Set<string> {
  const words = text.toLowerCase().replace(/['’]/g, '').replace(/new years?/g, 'winter').match(/[a-z0-9]+/g) ?? []
  return new Set(
    words
      .filter((word) => !STOP_WORDS.has(word))
      .map(stem)
      .map((word) => SYNONYM_STEMS.get(word) ?? word),
  )
}

/** A word found only in the answer is weaker evidence than one in the question. */
const ANSWER_WEIGHT = 0.6
/** Share of the query, weighted by word rarity, that an entry must cover to count as an answer. */
const MIN_SCORE = 0.5

/** Entries that cover enough of the query, best first. Returns [] rather than a weak guess. */
export function searchFaqs(faqs: Faq[], query: string): Faq[] {
  const entries = faqs.map((faq) => {
    const question = tokens(faq.question)
    return { faq, question, answer: tokens(faq.answer), size: question.size }
  })
  const words = [...tokens(query)].map((word) => {
    const seenIn = entries.filter((e) => e.question.has(word) || e.answer.has(word)).length
    return { word, rarity: Math.log(1 + entries.length / Math.max(seenIn, 1)) }
  })
  const total = words.reduce((sum, { rarity }) => sum + rarity, 0)
  if (total === 0) return []

  return entries
    .map((entry) => {
      const covered = words.reduce((sum, { word, rarity }) => {
        if (entry.question.has(word)) return sum + rarity
        return entry.answer.has(word) ? sum + rarity * ANSWER_WEIGHT : sum
      }, 0)
      return { ...entry, score: covered / total }
    })
    .filter((entry) => entry.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.size - b.size)
    .map((entry) => entry.faq)
}
