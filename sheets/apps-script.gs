// FreshStart bookings log: receives every booking change from freshstartcleaningqc.com.
// Setup: in the Google Sheet, Extensions → Apps Script, paste this file, then
// Project Settings → Script properties → add TOKEN (the same value as SHEET_TOKEN in Cloudflare).
// Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone → Deploy.
// Copy the web app URL into Cloudflare as the SHEET_WEBHOOK_URL secret.
const HEAD = ['Booking no.', 'Status', 'Booked (Manila)', 'Service', 'Job date', 'Start time', 'Customer', 'Mobile', 'Email', 'Area', 'Address', 'Total (₱)', 'Due now (₱)', 'Paid (₱)', 'Balance (₱)', 'Paid by', 'Payment ref', 'Payment verified', 'Price breakdown', 'Notes', 'Last updated'];
const LOG_HEAD = ['When (Manila)', 'Booking no.', 'What happened', 'Amount (₱)', 'Customer', 'Service', 'Booking total (₱)', 'Paid so far (₱)'];

function sheet_(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) { sh.appendRow(head); sh.setFrozenRows(1); sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#E3F1EC'); }
  return sh;
}

function doPost(e) {
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad json' }); }
  if (!token || body.token !== token) return out_({ ok: false, error: 'bad token' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_('Bookings', HEAD);
    const n = Math.max(sh.getLastRow() - 1, 0);
    const refs = n ? sh.getRange(2, 1, n, 1).getValues().map((r) => r[0]) : [];
    (body.rows || []).forEach((r) => {
      const i = refs.indexOf(r[0]);
      if (i >= 0) sh.getRange(i + 2, 1, 1, r.length).setValues([r]);
      else { sh.appendRow(r); refs.push(r[0]); }
    });
    if (body.log) sheet_('Transaction log', LOG_HEAD).appendRow(body.log);
  } finally { lock.releaseLock(); }
  return out_({ ok: true });
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
