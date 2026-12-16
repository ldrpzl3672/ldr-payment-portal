import { PDFDocument, StandardFonts } from 'pdf-lib';

export async function collectStatements(read, customerId) {
  const groups = new Map();
  const seen = new Set();
  for (let page = 1; ; page++) {
    const data = await read('invoices', {
      filter_by: 'Status.Unpaid', page, per_page: 200,
      ...(customerId && { customer_id: customerId }),
    });
    for (const item of data.invoices) {
      const id = String(item.customer_id);
      if (customerId && id !== customerId) throw new Error('Unexpected customer');
      if (!['sent','unpaid','overdue','partially_paid','viewed','open'].includes(item.status)
          || Number(item.balance) <= 0) continue;
      const cents = Math.round(Number(item.balance) * 100);
      if (!/^\d+$/.test(id) || !item.invoice_id || !Number.isSafeInteger(cents) || !item.currency_code)
        throw new Error('Incomplete invoice');
      if (seen.has(String(item.invoice_id))) continue;
      seen.add(String(item.invoice_id));
      if (!groups.has(id)) groups.set(id, { id, name: item.customer_name, rows: [] });
      groups.get(id).rows.push({
        id: item.invoice_id, number: item.invoice_number, date: item.date,
        due: item.due_date || '-', currency: item.currency_code, cents,
      });
    }
    if (!data.page_context?.has_more_page) break;
  }
  return [...groups.values()];
}

export async function statementPdf(group) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const totals = new Map();
  let page, y;
  function line(text, x, width, face = font, size = 11, right = false) {
    const value = String(text).replace(/[\r\n\t]/g, ' ');
    const length = face.widthOfTextAtSize(value, size);
    const scale = Math.min(1, width / Math.max(1, length));
    page.drawText(value, { x: right ? x + width - length * scale : x, y, font: face, size: size * scale });
  }
  function newPage() {
    page = doc.addPage([612, 792]);
    y = 740;
    line('Lester Digital Reprographics', 40, 380, bold, 19);
    line('Page ' + doc.getPageCount(), 460, 110, font, 10, true);
    y -= 31;
    line('Open invoices', 40, 280, bold, 16);
    line(new Date().toLocaleDateString('en-US', {timeZone:'America/Chicago'}), 430, 140, font, 11, true);
    y -= 25;
    line(group.name || group.id, 40, 530, bold, 13);
    y -= 34;
    line('Invoice', 40, 160, bold);
    line('Date', 215, 95, bold);
    line('Due date', 320, 95, bold);
    line('Balance due', 425, 145, bold, 11, true);
    y -= 23;
  }
  newPage();
  for (const row of group.rows.sort((a,b) => a.date.localeCompare(b.date))) {
    if (y < 85) newPage();
    line(row.number, 40, 160);
    line(row.date, 215, 95);
    line(row.due, 320, 95);
    line(row.currency + ' ' + (row.cents / 100).toFixed(2), 425, 145, font, 11, true);
    totals.set(row.currency, (totals.get(row.currency) || 0) + row.cents);
    y -= 19;
  }
  y -= 10;
  for (const [currency, cents] of totals) {
    if (y < 40) newPage();
    line('Total due   ' + currency + ' ' + (cents / 100).toFixed(2), 230, 340, bold, 14, true);
    y -= 22;
  }
  return doc.save();
}
