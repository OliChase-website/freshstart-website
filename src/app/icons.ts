// Inline 24px stroke icons for the customer app (same style as the website tab bar).
const s = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const icons: Record<string, string> = {
  standard: s('<path d="M4 20h16"/><path d="M7 20V9l5-4 5 4v11"/><path d="M10 20v-5h4v5"/>'),
  deep: s('<path d="M14 3l-1.5 6H17l-7 12 1.5-8H7z"/>'),
  moveout: s('<rect x="3" y="7" width="12" height="10" rx="1.5"/><path d="M15 10h3.5l2.5 3v4h-6"/><circle cx="7" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/>'),
  afterparty: s('<path d="M5 21 9 9l6 6z"/><path d="M13 4v2M18 6l-1.5 1.5M20 11h-2M15.5 2.5 15 4.5"/>'),
  airbnb: s('<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2 2M14 9l2 2"/>'),
  office: s('<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M8 7h2M14 7h2M8 11h2M14 11h2M8 15h2M14 15h2"/>'),
  pressure: s('<path d="M3 8h8l2 2v3H3z"/><path d="M13 11h4l4-3"/><path d="M18 13v1M20 15v1M16 15v1M18 17v1"/>'),
  car: s('<path d="M4 16v-4l2-5h12l2 5v4z"/><path d="M4 12h16"/><circle cx="7.5" cy="16.5" r="1.5"/><circle cx="16.5" cy="16.5" r="1.5"/>'),
  property: s('<path d="M12 3 4 7v6c0 4.5 3.4 7.4 8 8 4.6-.6 8-3.5 8-8V7z"/><path d="m9 12 2 2 4-4"/>'),
  more: s('<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>'),
  pin: s('<path d="M12 21s-7-6.6-7-12a7 7 0 0 1 14 0c0 5.4-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>'),
  chevron: s('<path d="m9 6 6 6-6 6"/>'),
  back: s('<path d="m15 6-6 6 6 6"/>'),
  close: s('<path d="M6 6l12 12M18 6 6 18"/>'),
  phone: s('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
  chat: s('<path d="M4 18.5V6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8z"/>'),
  viber: s('<path d="M12 3c5 0 8 2.5 8 7.5S17 18 12 18h-1l-3.5 3v-3.4C5 16.6 4 14 4 10.5 4 5.5 7 3 12 3z"/><path d="M10 8c0 2.5 1.5 4.5 4 5"/>'),
  locate: s('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'),
  calendar: s('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 9.5h16M8.5 3v4M15.5 3v4"/>'),
};
