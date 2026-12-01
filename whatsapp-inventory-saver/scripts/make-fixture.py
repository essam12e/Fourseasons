"""Builds tests/fixtures/inventory-template.xlsx: same structure as a real
inventory sheet (RTL, merged title, header row, "أعمال اليوم" separator rows,
pre-numbered sequence column, embedded product images in column H)."""
import io, sys
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Font, Alignment, Border, Side
from PIL import Image, ImageDraw

out = sys.argv[1]
wb = Workbook(); ws = wb.active; ws.title = 'ورقة1'
ws.sheet_view.rightToLeft = True
thin = Side(style='thin'); border = Border(left=thin, right=thin, top=thin, bottom=thin)
ws['A1'] = 'جرد مستودع - اختبار'; ws.merge_cells('A1:H1'); ws['A1'].font = Font(bold=True, size=16)
headers = ['التسلسل', 'الباركود ', 'رقم الصنف ', 'اسم الصنف ', 'الوحدة', 'الجرد الفعلي ', 'ملاحظات ', 'الصور']
for i, h in enumerate(headers, 1):
    c = ws.cell(2, i, h); c.font = Font(bold=True); c.border = border
ws['A3'] = 'أعمال اليوم 1'; ws.merge_cells('A3:H3')
seq = 0
for r in range(4, 64):
    if r == 34:
        ws.cell(r, 1, 'أعمال اليوم 2'); ws.merge_cells(f'A{r}:H{r}'); continue
    seq += 1
    ws.cell(r, 1, seq)
    for c in range(1, 8):
        ws.cell(r, c).border = border; ws.cell(r, c).alignment = Alignment(horizontal='center')
    ws.row_dimensions[r].height = 60
data = [(4, 8122, 'درع تكريم كرة قدم', 6, None, (200, 40, 40)), (5, 8121, 'درع تكريم', 11, 'فضي', (40, 160, 40)),
        (6, 8121, 'درع تكريم', 4, 'ذهبي', (40, 40, 200)), (7, '186-1', 'مطارة ماء', 8, None, (200, 200, 40)),
        (8, '186-2', 'مطارة ماء', 6, None, (40, 200, 200)), (9, 7344, 'شنطة كورة', 13, '5كور', (120, 40, 160))]
for row, sku, name, qty, note, color in data:
    ws.cell(row, 3, sku); ws.cell(row, 4, name); ws.cell(row, 6, qty)
    if note: ws.cell(row, 7, note)
    im = Image.new('RGB', (160, 120), color); d = ImageDraw.Draw(im); d.rectangle((30, 20, 130, 100), outline=(255, 255, 255), width=6)
    buf = io.BytesIO(); im.save(buf, 'JPEG'); buf.seek(0)
    xi = XLImage(buf); xi.width, xi.height = 80, 60; ws.add_image(xi, f'H{row}')
ws.column_dimensions['D'].width = 30; ws.column_dimensions['H'].width = 20
wb.save(out)
