import { describe, it, expect } from 'vitest'
import { datesMentioned, eventEmailDate, parseRequests } from '@/lib/listings/parse'

const sent = '2026-11-25T18:28:00Z'

describe('datesMentioned', () => {
  it('reads day-month, month-day and dd/mm, next occurrence on or after the send date', () => {
    expect(datesMentioned('Join us on 12TH DECEMBER', sent)[0].slice(0, 10)).toBe('2026-12-12')
    expect(datesMentioned('Christmas Carols, Sun 6 Dec from 6pm', sent)[0].slice(0, 10)).toBe('2026-12-06')
    expect(datesMentioned('party on December 18th', sent)[0].slice(0, 10)).toBe('2026-12-18')
    expect(datesMentioned('see you 18/12', sent)[0].slice(0, 10)).toBe('2026-12-18')
    expect(datesMentioned('back on 3 January', sent)[0].slice(0, 10)).toBe('2027-01-03')
  })
  it('ignores dates already past when a year is given', () => {
    expect(datesMentioned('held on 12 November 2026', sent)).toEqual([])
  })
})

describe('eventEmailDate', () => {
  const megan = `This Christmas ML Interior Design and Adventures in Furniture are coming together to deliver a complementary interior design workshop.
WHEN..
12TH DECEMBER
• Workshop 12-1pm ~ limited spaces so make sure to book in
Please scan the QR code to secure your place.`

  it('spots a business emailing about its own event', () => {
    expect(eventEmailDate('FW: Advertise Christmas event for local interior design business', megan, megan, sent)?.slice(0, 10)).toBe('2026-12-12')
  })
  it('leaves out invoices, auto-replies and mailing lists', () => {
    expect(eventEmailDate('FW: The Chiswick Calendar CIC Invoice 1819', megan, megan, sent)).toBeNull()
    expect(eventEmailDate('Thank you for your Message!', megan, megan, sent)).toBeNull()
    expect(eventEmailDate('Christmas at the Pier', megan, megan + '\nUnsubscribe', sent)).toBeNull()
  })
  it('needs both an event and something asking for it to be listed or promoted', () => {
    expect(eventEmailDate('Lunch', 'Can we meet on 12 December?', 'Can we meet on 12 December?', sent)).toBeNull()
  })
})

describe('parseRequests with an emailed event', () => {
  it('makes a not-sent listing request carrying the event date', () => {
    const raw = `From: Chiswick Calendar <info@thechiswickcalendar.co.uk>
To: inbox@correspondenceclerk.com
Subject: FW: Advertise Christmas event for local interior design business

${megan()}`
    const reqs = parseRequests([{
      id: 'e1', entry_date: sent, direction: 'received', business_id: 'b1', raw_text_original: raw,
      formatted_text_current: megan(),
    }])
    expect(reqs).toHaveLength(1)
    expect(reqs[0].source).toBe('email')
    expect(reqs[0].title).toBe('Advertise Christmas event for local interior design business')
    expect(reqs[0].event_date?.slice(0, 10)).toBe('2026-12-12')
    expect(reqs[0].sent_to_cleo_at).toBeNull()
  })
  it('ignores emails Tom sent', () => {
    const raw = `From: info@thechiswickcalendar.co.uk\nSubject: Re: Christmas event\n\n${megan()}`
    expect(parseRequests([{ id: 'e2', entry_date: sent, direction: 'sent', business_id: 'b1', raw_text_original: raw }])).toHaveLength(0)
  })
})

function megan() {
  return `This Christmas ML Interior Design and Adventures in Furniture are coming together to deliver a complementary interior design workshop.
WHEN..
12TH DECEMBER
• Workshop 12-1pm ~ limited spaces so make sure to book in
Please scan the QR code to secure your place.`
}
