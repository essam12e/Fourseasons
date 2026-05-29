import { brand } from "@/data/site";

export type QuoteFormValues = {
  name: string;
  company: string;
  mobile: string;
  email: string;
  products: string;
  quantity: string;
  city: string;
  notes: string;
};

export function buildWhatsAppUrl(message: string, phone = brand.whatsappNumber) {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export function buildQuoteMessage(values: QuoteFormValues) {
  return `مرحبًا، أود طلب عرض سعر من شركة أربع مواسم للتجارة المحدودة.

الاسم: ${values.name}
اسم الجهة: ${values.company}
رقم الجوال: ${values.mobile}
البريد: ${values.email}
نوع المنتجات: ${values.products}
الكمية التقريبية: ${values.quantity}
المدينة: ${values.city}
الملاحظات: ${values.notes}`;
}

export function buildQuoteWhatsAppUrl(values: QuoteFormValues) {
  return buildWhatsAppUrl(buildQuoteMessage(values));
}
