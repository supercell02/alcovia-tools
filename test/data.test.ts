import { describe, expect, it } from 'vitest'
import { call } from './helpers'

const ids = (rows: any[], key: string) => rows.map((row) => row[key])

describe('messy rows', () => {
  const sessions = async (caller: string, student_id: string, status?: string) =>
    (await call(caller, 'list_sessions', { student_id, status })).data.sessions

  it('returns the repeated S057 once', async () => {
    const past = await sessions('P012', 'ST012', 'past')
    expect(ids(past, 'session_id')).toEqual(['S058', 'S059', 'S057'])
  })

  it('reports UTC times in India time and still knows they are upcoming', async () => {
    const [next] = await sessions('ST007', 'ST007', 'upcoming')
    expect(next).toMatchObject({ session_id: 'S007', start: '2026-12-21T11:30:00+05:30' })
  })

  it('treats a stale "scheduled" session in the past as past', async () => {
    expect(ids(await sessions('ST002', 'ST002', 'upcoming'), 'session_id')).toEqual(['S020'])
    expect(ids(await sessions('ST002', 'ST002', 'past'), 'session_id')).toContain('S006')
  })

  it('leaves a cancelled future session out of upcoming, but not out of the full list', async () => {
    expect(ids(await sessions('P005', 'ST004', 'upcoming'), 'session_id')).toEqual(['S028'])
    expect(ids(await sessions('P005', 'ST004', 'past'), 'session_id')).not.toContain('S009')
    const all = await sessions('P005', 'ST004')
    expect(all.find((s: any) => s.session_id === 'S009').status).toBe('cancelled')
  })

  it('reports a missing summary as null, not as an empty string', async () => {
    const past = await sessions('ST009', 'ST009', 'past')
    expect(past.find((s: any) => s.session_id === 'S011').summary).toBeNull()
  })

  it('places DD/MM/YYYY entries correctly in order and in date ranges', async () => {
    const entries = async (student_id: string, range = {}) =>
      (await call(student_id, 'get_progress', { student_id, ...range })).data.entries
    expect(ids(await entries('ST006'), 'log_id')).toEqual(['L021', 'L024', 'L022', 'L023'])
    expect(await entries('ST002', { from: '2026-12-17', to: '2026-12-17' })).toMatchObject([
      { log_id: 'L006', date: '2026-12-17' },
    ])
    expect(await entries('ST011', { from: '2026-11-09', to: '2026-11-09' })).toHaveLength(1)
  })

  it('finds the entry filed under "st003" and corrects its id', async () => {
    const { data } = await call('P003', 'get_progress', { student_id: 'ST003' })
    expect(data.entries[0]).toMatchObject({ log_id: 'L010', student_id: 'ST003' })
  })
})

describe('names', () => {
  const find = async (caller: string, name: string) =>
    ids((await call(caller, 'list_students', { name })).data.students, 'name')

  it('returns both Aaravs so the assistant can ask which one', async () => {
    expect(await find('C02', 'aarav')).toEqual(['Aarav Mehta', 'Aarav Khanna'])
    expect(await find('C02', '  AARAV   khanna ')).toEqual(['Aarav Khanna'])
  })

  it('copes with apostrophes', async () => {
    expect(await find('C02', 'dsouza')).toEqual(["Kiara D'Souza"])
  })

  it('does not offer a near miss', async () => {
    expect(await find('C02', 'Arav')).toEqual([])
  })
})

describe('when the data cannot answer', () => {
  it('asks which child when a parent of two does not say', async () => {
    const reply = await call('P004', 'list_sessions', { status: 'upcoming' })
    expect(reply.error?.code).toBe('needs_clarification')
    expect(reply.error?.message).toMatch(/Kabir Sethi.*Anaya Sethi/)
  })

  it('says a new student has no roadmap, and no progress yet', async () => {
    const roadmap = await call('P015', 'get_roadmap', { student_id: 'ST015' })
    expect(roadmap.error).toEqual({
      code: 'not_found',
      message: 'Neil Banerjee does not have a roadmap yet.',
    })
    const progress = await call('P015', 'get_progress', { student_id: 'ST015' })
    expect(progress.data.entries).toEqual([])
  })

  it('warns when a later entry contradicts a "done" milestone', async () => {
    const { data } = await call('P002', 'get_roadmap', { student_id: 'ST002' })
    expect(data.warnings).toHaveLength(1)
    expect(data.warnings[0]).toMatch(/ST002-G1-M2.*2026-12-18/)
  })

  it('adds no warnings field to anyone else', async () => {
    for (let n = 1; n <= 14; n++) {
      const student_id = `ST${String(n).padStart(3, '0')}`
      if (student_id === 'ST002') continue
      const { data } = await call(student_id, 'get_roadmap', { student_id })
      expect(Object.keys(data)).toEqual(['student_id', 'updated_at', 'goals'])
    }
  })

  it.each([
    { from: '2026-12-21', to: '2026-11-01' },
    { from: '2026-02-30' },
    { from: '01/11/2026' },
    { to: 'yesterday' },
  ])('refuses the date range %j', async (range) => {
    const reply = await call('ST001', 'get_progress', { student_id: 'ST001', ...range })
    expect(reply.error?.code).toBe('invalid_request')
  })

  it('includes both ends of a range', async () => {
    const range = { from: '2026-11-17', to: '2026-11-22' }
    const { data } = await call('ST001', 'get_progress', { student_id: 'ST001', ...range })
    expect(ids(data.entries, 'log_id')).toEqual(['L003', 'L002'])
  })
})

describe('search_faqs', () => {
  const search = async (query: string) =>
    ids((await call('P001', 'search_faqs', { query })).data.results, 'faq_id')

  it.each([
    ['What is the Alcovia programme?', 'F001'],
    ['tell me about alcovia', 'F001'],
    ['refund', 'F018'],
    ['can I get my money back', 'F018'],
    ['how do I reschedule a session', 'F017'],
    ['how many times can we move a session', 'F017'],
    ['how much notice to reschedule', 'F017'],
    ['can we pause the programme', 'F011'],
    ['pausing for exams', 'F011'],
    ['winter break', 'F016'],
    ['are there sessions over the christmas holidays', 'F016'],
    ['missed session', 'F005'],
    ['what happens if my son misses a session', 'F005'],
    ['contact my coach', 'F006'],
    ['when are the workshops', 'F009'],
    ['change mentor', 'F010'],
    ['payment methods', 'F014'],
    ['workshop timings', 'F009'],
    ['discount', 'F015'],
    ['can I pay by UPI', 'F014'],
    ['can I pay in instalments', 'F014'],
    ['sibling discount', 'F015'],
    ['whatsapp support hours', 'F022'],
    ['do students get a certificate', 'F023'],
    ['help with university applications', 'F024'],
    ['is my data private and protected', 'F019'],
    ['download the app', 'F008'],
    ['progress report for parents', 'F007'],
    ['what is a roadmap', 'F012'],
    ['how is progress tracked', 'F013'],
    ['how long are coach check-ins', 'F004'],
    ['how long is the programme', 'F001'],
    ['what age is the program for', 'F001'],
    ['how do I get in touch with the coach', 'F006'],
    ['can we switch mentors', 'F010'],
    ['privacy policy', 'F019'],
    ['are there sessions on new year', 'F016'],
    ['is there any discount for my second child', 'F015'],
  ])('"%s" finds %s first', async (query, faqId) => {
    expect((await search(query))[0]).toBe(faqId)
  })

  it.each([
    'What is the capital of France?',
    'Do you provide school transport?',
    'Is lunch included?',
    'What is the dress code?',
    'Where is your office?',
    'How much does the programme cost?',
    'Can I cancel the programme?',
    'Are sessions recorded?',
    'Do you offer scholarships?',
    'What is the dress policy?',
    'What retention discount can I get?', // must not fall back to the sibling discount
    'hello',
    '???',
  ])('"%s" finds nothing rather than a guess', async (query) => {
    expect(await search(query)).toEqual([])
  })

  it('never returns the superseded refund and reschedule answers', async () => {
    for (const query of ['refund policy', 'reschedule a session', 'full refund 30 days']) {
      const found = await search(query)
      expect(found).not.toContain('F002')
      expect(found).not.toContain('F003')
    }
  })
})
