"use client";

import Image from "next/image";
import { motion } from "framer-motion";
import { sectors, whyUs } from "@/data/site";

const toneClass: Record<string, string> = {
  green: "bg-green-50 text-[var(--deep-green)] border-green-100",
  blue: "bg-cyan-50 text-[var(--sky-blue)] border-cyan-100",
  orange: "bg-orange-50 text-[var(--orange)] border-orange-100",
  yellow: "bg-yellow-50 text-yellow-700 border-yellow-100",
};

export default function Sectors() {
  return (
    <section id="sectors" className="section-padding relative overflow-hidden bg-[var(--deep-green)]">
      <Image
        src="/images/sectors/warehouse.png"
        alt="مستودع وتجهيز منتجات شركة أربع مواسم للتجارة المحدودة"
        fill
        sizes="100vw"
        className="object-cover opacity-88"
      />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(248,250,246,0.80)_0%,rgba(248,250,246,0.58)_45%,rgba(31,92,53,0.18)_100%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_24%,rgba(255,255,255,0.36),transparent_30%),radial-gradient(circle_at_82%_78%,rgba(22,169,214,0.10),transparent_34%)]" />

      <div className="container-shell relative">
        <div className="mx-auto max-w-3xl text-center drop-shadow-[0_2px_18px_rgba(255,255,255,0.55)]">
          <span className="section-kicker">القطاعات</span>
          <h2 className="section-title mt-5">نخدم الجهات التي تحتاج توريدًا مستقرًا</h2>
        </div>

        <div className="mt-12 grid gap-4 rounded-[34px] border border-white/58 bg-white/42 p-4 shadow-2xl shadow-green-950/16 backdrop-blur-[5px] sm:grid-cols-2 lg:grid-cols-4 lg:p-6">
            {sectors.map((sector, index) => {
              const Icon = sector.icon;
              return (
                <motion.div
                  key={sector.title}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.24 }}
                  transition={{ delay: index * 0.05, duration: 0.48 }}
                  className={`group rounded-[28px] border bg-white/82 p-5 shadow-sm backdrop-blur-[2px] transition hover:-translate-y-2 hover:bg-white hover:shadow-2xl hover:shadow-green-900/10 ${
                    toneClass[sector.tone]
                  } ${index === 0 || index === 4 ? "lg:col-span-2" : ""}`}
                >
                  <div className="flex items-center justify-between gap-4">
                    <h3 className="text-xl font-black">{sector.title}</h3>
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white shadow-sm transition group-hover:scale-110">
                      <Icon size={24} />
                    </span>
                  </div>
                </motion.div>
              );
            })}
        </div>
      </div>
    </section>
  );
}

export function WhyUs() {
  return (
    <section className="section-padding bg-white">
      <div className="container-shell grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
        <div>
          <span className="section-kicker">لماذا تختار أربع مواسم؟</span>
          <h2 className="section-title mt-5">تفاصيل صغيرة تصنع توريدًا أفضل</h2>
          <p className="section-lead mt-5">
            نركز على جودة الطلب، وضوح التواصل، والمرونة التي يحتاجها قطاع
            الأعمال في طلباته اليومية والمتكررة.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {whyUs.map((item, index) => {
            const Icon = item.icon;
            return (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ delay: index * 0.04, duration: 0.45 }}
                className="rounded-[24px] border border-green-100 bg-[var(--background)] p-5 transition hover:-translate-y-1 hover:bg-white hover:shadow-xl hover:shadow-green-900/8"
              >
                <Icon className="mb-4 text-[var(--primary-green)]" size={26} />
                <h3 className="font-black leading-8 text-[var(--text-dark)]">
                  {item.title}
                </h3>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
