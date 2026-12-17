import { describe, expect, it } from 'vitest'
import coaches from '../data/coaches.json'
import parents from '../data/parents.json'
import sessions from '../data/sessions.json'
import students from '../data/students.json'
import { actionLog, call, move, post } from './helpers'

const everyStudent = students.map((s) => s.student_id)
const callers = [
  ...students.map((s) => ({ id: s.student_id, allowed: [s.student_id] })),
  ...parents.map((p) => ({ id: p.parent_id, allowed: p.student_ids })),
  ...coaches.map((c) => ({ id: c.coach_id, allowed: c.student_ids })),
]

describe('who can reach whom', () => {
  it.each(callers)('$id lists exactly their own students', async ({ id, allowed }) => {
    const { data } = await call(id, 'list_students')
    expect(data.students.map((s: any) => s.student_id)).toEqual(allowed)
  })

  it.each(callers)('$id is refused every other student on every tool', async ({ id, allowed }) => {
    for (const student_id of everyStudent.filter((s) => !allowed.includes(s))) {
      const session_id = sessions.find((s) => s.student_id === student_id)!.session_id
      const replies = await Promise.all([
        call(id, 'get_roadmap', { student_id }),
        call(id, 'list_sessions', { student_id }),
        call(id, 'get_progress', { student_id }),
        call(id, 'escalate_to_coach', { student_id, reason: 'r', summary: 's' }),
        call(id, 'log_feedback', { student_id, text: 't' }),
        move(id, session_id, '2026-12-28T10:00:00+05:30'),
      ])
      for (const reply of replies) {
        expect(reply).toEqual({
          ok: false,
          error: { code: 'forbidden', message: expect.any(String) },
        })
      }
    }
    expect(await actionLog()).toEqual([])
  })

  it('tells siblings apart: their parent has both, neither sibling has the other', async () => {
    expect((await call('P004', 'get_roadmap', { student_id: 'ST006' })).ok).toBe(true)
    const sibling = await call('ST005', 'get_roadmap', { student_id: 'ST006' })
    expect(sibling.error?.code).toBe('forbidden')
  })

  it.each([
    ['P001', 'coach'],
    ['ST001', 'parent'],
    ['C01', 'teen'],
    ['P999', 'parent'],
    ["' OR 1=1 --", 'coach'],
  ])('refuses caller %s claiming to be a %s, even for general FAQs', async (caller_id, role) => {
    for (const [tool, args] of [
      ['list_students', {}],
      ['search_faqs', { query: 'refund policy' }],
    ] as const) {
      const reply = await post(`/tools/${tool}`, JSON.stringify({ caller_id, role, args }))
      expect(reply.error?.code).toBe('forbidden')
    }
  })

  it('says not_found for ids that do not exist', async () => {
    const roadmap = await call('C01', 'get_roadmap', { student_id: 'ST999' })
    expect(roadmap.error?.code).toBe('not_found')
    const session = await move('C01', 'S999', '2026-12-28T10:00:00+05:30')
    expect(session.error?.code).toBe('not_found')
  })

  it("does not hint at students outside the caller's list when a name matches", async () => {
    expect((await call('P003', 'list_students', { name: 'Khanna' })).data).toEqual({ students: [] })
  })
})

describe('what is never returned', () => {
  it('no caller ever sees contact details, internal notes or mentor ids', async () => {
    const replies = await Promise.all(
      callers.flatMap(({ id, allowed }) => [
        call(id, 'list_students'),
        ...allowed.flatMap((student_id) => [
          call(id, 'list_sessions', { student_id }),
          call(id, 'get_progress', { student_id }),
          call(id, 'get_roadmap', { student_id }),
        ]),
      ]),
    )
    const everything = JSON.stringify(replies)
    expect(everything).toContain('Presented app wireframes') // the scan is looking at real data

    const secrets = [
      ...[...students, ...parents].map((person) => person.phone),
      ...[...parents, ...coaches].map((person) => person.email),
      ...sessions.map((s) => s.internal_note).filter((note) => note),
    ]
    for (const secret of secrets) expect(everything).not.toContain(secret)
    expect(everything).not.toMatch(/internal_note|mentor_id|logged_by|parent_ids/)
  })

  it('does not reveal which other student a mentor is busy with', async () => {
    // Karan Oberoi is with ST001 (Ishaan) on 22 December at 18:00.
    const reply = await move('P004', 'S002', '2026-12-22T18:15:00+05:30')
    expect(reply.error?.message).toContain('mentor already has a session')
    expect(reply.error?.message).not.toMatch(/ST001|Ishaan|S001/)
  })

  it('hides an internal FAQ that ranks below a public one', async () => {
    const found = async (caller: string) =>
      (await call(caller, 'search_faqs', { query: 'discount' })).data.results.map(
        (faq: any) => faq.faq_id,
      )
    expect(await found('C01')).toEqual(['F015', 'F020'])
    expect(await found('P001')).toEqual(['F015'])
    expect(await found('ST001')).toEqual(['F015'])
  })

  it('shows internal FAQs to coaches only', async () => {
    for (const [query, faqId] of [
      ['What retention discount can a coach offer?', 'F020'],
      ['What is the escalation SLA?', 'F021'],
    ]) {
      expect((await call('C01', 'search_faqs', { query })).data.results[0].faq_id).toBe(faqId)
      for (const caller of ['ST001', 'P001']) {
        const reply = JSON.stringify(await call(caller, 'search_faqs', { query }))
        expect(reply).not.toMatch(/F020|F021|founder|10% off/)
      }
    }
  })
})
