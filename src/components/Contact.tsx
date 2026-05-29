"use client";

import { MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { motion } from "framer-motion";
import { brand } from "@/data/site";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

const mapEmbedUrl =
  "https://www.google.com/maps?q=%D8%AC%D8%AF%D8%A9%20%D8%AD%D9%8A%20%D8%A7%D9%84%D9%85%D9%86%D8%A7%D8%B1%20%D8%B4%D8%A7%D8%B1%D8%B9%20%D8%A7%D8%A8%D9%86%20%D9%8A%D8%B2%D9%8A%D8%AF%20%D8%A7%D9%84%D8%B7%D8%A7%D8%A6%D9%8A&output=embed";

export default function Contact() {
  const whatsappUrl = buildWhatsAppUrl(
    "مرحبًا، أود التواصل مع شركة أربع مواسم للتجارة المحدودة."
  );

  return (
    <section id="contact" className="section-padding bg-white">
      <div className="container-shell grid gap-8 lg:grid-cols-[0.95fr_1.05fr]">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.55 }}
        >
          <span className="section-kicker">تواصل معنا</span>
          <h2 className="section-title mt-5">{brand.nameAr}</h2>
          <div className="mt-8 grid gap-3">
            <ContactRow icon={Phone} label="الجوال" value={brand.phoneDisplay} />
            <ContactRow
              icon={MessageCircle}
              label="واتساب"
              value={brand.whatsappDisplay}
            />
            <ContactRow icon={MapPin} label="العنوان" value={brand.address} />
          </div>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <a
              href={brand.mapsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--deep-green)] px-6 py-4 font-extrabold text-white shadow-lg shadow-green-900/15 transition hover:-translate-y-1 hover:bg-[var(--primary-green)]"
            >
              <Navigation size={19} />
              فتح الموقع على Google Maps
            </a>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-green-100 bg-white px-6 py-4 font-extrabold text-[var(--deep-green)] shadow-sm transition hover:-translate-y-1"
            >
              <MessageCircle size={19} />
              تواصل عبر واتساب
            </a>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.58 }}
          className="relative overflow-hidden rounded-[34px] border border-green-100 bg-white p-3 shadow-2xl shadow-green-950/16"
        >
          <div className="relative min-h-[430px] overflow-hidden rounded-[26px] bg-[var(--background)]">
            <iframe
              title="موقع شركة أربع مواسم للتجارة المحدودة على Google Maps"
              src={mapEmbedUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="absolute inset-0 h-full w-full border-0"
            />
            <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-[24px] border border-white/70 bg-white/92 p-5 text-center shadow-2xl backdrop-blur">
              <MapPin className="mx-auto mb-2 text-[var(--primary-green)]" size={34} />
              <h3 className="text-2xl font-black text-[var(--deep-green)]">
                جدة، حي المنار
              </h3>
              <p className="mt-2 leading-7 text-zinc-700">
                شارع ابن يزيد الطائي
              </p>
              <a
                href={brand.mapsUrl}
                target="_blank"
                rel="noreferrer"
                className="pointer-events-auto mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-white px-6 py-3 font-extrabold text-[var(--deep-green)] shadow-lg ring-1 ring-green-100 transition hover:-translate-y-1"
              >
                <Navigation size={18} />
                الاتجاهات
              </a>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

type ContactRowProps = {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
  value: string;
};

function ContactRow({ icon: Icon, label, value }: ContactRowProps) {
  return (
    <div className="flex items-center gap-4 rounded-3xl border border-green-100 bg-[var(--background)] p-4">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white text-[var(--primary-green)] shadow-sm">
        <Icon size={22} />
      </span>
      <span>
        <span className="block text-sm font-bold text-zinc-500">{label}</span>
        <span className="block font-extrabold leading-8 text-[var(--text-dark)]">
          {value}
        </span>
      </span>
    </div>
  );
}
