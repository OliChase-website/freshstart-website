// Dates FreshStart is closed. Edit "closedDates" in src/data/business.json (YYYY-MM-DD): the booking
// forms, the booking API and the opening hours in structured data all read this list.
// Keep the Google Business Profile holiday hours in step.
import biz from '../data/business.json';

export const CLOSED_DATES = biz.closedDates || [];
export const isClosed = (date) => CLOSED_DATES.includes(date);
export const CLOSED_MSG = 'Sorry, we are closed on that date. Please choose another day.';
