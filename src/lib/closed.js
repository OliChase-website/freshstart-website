// Days FreshStart is closed. Edit src/data/business.json: "closedDates" for single dates (YYYY-MM-DD) and
// "closedWeekdays" for days closed every week (0 = Sunday, 1 = Monday). The booking forms and the booking API
// read both; the opening hours text and "openingHours" there are separate, so change them together.
// Keep the Google Business Profile hours in step.
import biz from '../data/business.json';

export const CLOSED_DATES = biz.closedDates || [];
export const CLOSED_WEEKDAYS = biz.closedWeekdays || [];
const closedWeekday = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && CLOSED_WEEKDAYS.includes(new Date(date + 'T00:00:00Z').getUTCDay());
export const isClosed = (date) => CLOSED_DATES.includes(date) || closedWeekday(date);
export const closedMsg = (date) => closedWeekday(date)
  ? 'Our cleaners are off on Mondays. Please choose Tuesday to Sunday.'
  : 'Sorry, we are closed on that date. Please choose another day.';
