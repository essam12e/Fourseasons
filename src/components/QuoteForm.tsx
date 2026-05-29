"use client";

import { Send } from "lucide-react";
import { FormEvent, useState } from "react";
import { buildQuoteWhatsAppUrl, type QuoteFormValues } from "@/lib/whatsapp";

const initialValues: QuoteFormValues = {
  name: "",
  company: "",
  mobile: "",
  email: "",
  products: "",
  quantity: "",
  city: "",
  notes: "",
};

export default function QuoteForm() {
  const [values, setValues] = useState(initialValues);

  const updateValue = (field: keyof QuoteFormValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    window.open(buildQuoteWhatsAppUrl(values), "_blank", "noopener,noreferrer");
  };

  return (
    <section id="quote" className="section-padding relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-1/2 bg-[var(--deep-green)]" />
      <div className="container-shell relative">
        <div className="grid overflow-hidden rounded-[36px] bg-white shadow-2xl shadow-green-950/16 lg:grid-cols-[0.72fr_1.28fr]">
          <div className="bg-[linear-gradient(155deg,var(--deep-green),var(--primary-green),var(--sky-blue))] p-8 text-white sm:p-10">
            <span className="inline-flex rounded-full bg-white/16 px-4 py-2 text-sm font-extrabold">
              طلب عرض سعر
            </span>
            <h2 className="mt-6 text-3xl font-black leading-tight sm:text-4xl">
              أرسل تفاصيل احتياجك مباشرة عبر واتساب
            </h2>
            <p className="mt-5 leading-8 text-white/86">
              املأ البيانات، وسيتم تجهيز رسالة منظمة بالصيغة المطلوبة وإرسالها
              إلى رقم الشركة عبر واتساب.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="grid gap-4 p-5 sm:p-8">
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="الاسم"
                value={values.name}
                onChange={(value) => updateValue("name", value)}
                required
              />
              <Field
                label="اسم الجهة أو الشركة"
                value={values.company}
                onChange={(value) => updateValue("company", value)}
              />
              <Field
                label="رقم الجوال"
                type="tel"
                value={values.mobile}
                onChange={(value) => updateValue("mobile", value)}
                required
              />
              <Field
                label="البريد الإلكتروني"
                type="email"
                value={values.email}
                onChange={(value) => updateValue("email", value)}
              />
              <Field
                label="نوع المنتجات المطلوبة"
                value={values.products}
                onChange={(value) => updateValue("products", value)}
                required
              />
              <Field
                label="الكمية التقريبية"
                value={values.quantity}
                onChange={(value) => updateValue("quantity", value)}
              />
              <Field
                label="المدينة"
                value={values.city}
                onChange={(value) => updateValue("city", value)}
              />
            </div>

            <label className="grid gap-2">
              <span className="text-sm font-extrabold text-[var(--deep-green)]">
                الملاحظات
              </span>
              <textarea
                value={values.notes}
                onChange={(event) => updateValue("notes", event.target.value)}
                rows={4}
                className="focus-ring resize-none rounded-3xl border border-green-100 bg-[var(--background)] px-4 py-3 leading-7 text-[var(--text-dark)]"
              />
            </label>

            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--deep-green)] px-7 py-4 font-extrabold text-white shadow-xl shadow-green-900/14 transition hover:-translate-y-1 hover:bg-[var(--primary-green)]"
            >
              <Send size={19} />
              إرسال الطلب عبر واتساب
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}

type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
};

function Field({ label, value, onChange, type = "text", required }: FieldProps) {
  return (
    <label className="grid gap-2">
      <span className="text-sm font-extrabold text-[var(--deep-green)]">
        {label}
      </span>
      <input
        type={type}
        value={value}
        required={required}
        onChange={(event) => onChange(event.target.value)}
        className="focus-ring h-12 rounded-full border border-green-100 bg-[var(--background)] px-4 text-[var(--text-dark)]"
      />
    </label>
  );
}
