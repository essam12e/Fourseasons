"use client";

import { motion } from "framer-motion";
import { services } from "@/data/services";

export default function Services() {
  return (
    <section id="services" className="section-padding relative overflow-hidden">
      <div className="absolute left-0 top-16 h-72 w-72 rounded-full bg-[var(--sky-blue)]/10 blur-3xl" />
      <div className="container-shell relative">
        <div className="mx-auto max-w-3xl text-center">
          <span className="section-kicker">خدماتنا</span>
          <h2 className="section-title mt-5">توريد غذائي مصمم لاحتياج التشغيل</h2>
          <p className="section-lead mt-4">
            خدمات عملية تساعد المطاعم والفنادق والمقاهي والمتاجر على تنظيم
            طلبات الغذاء اليومية والأسبوعية بثبات ووضوح.
          </p>
        </div>

        <div className="mt-12 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {services.map((service, index) => {
            const Icon = service.icon;
            return (
              <motion.article
                key={service.title}
                initial={{ opacity: 0, y: 26 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.22 }}
                transition={{ delay: index * 0.05, duration: 0.52 }}
                className="group relative overflow-hidden rounded-[28px] border border-white bg-white p-6 shadow-xl shadow-green-900/7 transition hover:-translate-y-2 hover:shadow-2xl hover:shadow-green-900/12"
              >
                <div className="absolute -left-10 -top-10 h-28 w-28 rounded-full bg-[var(--primary-green)]/10 transition group-hover:bg-[var(--sky-blue)]/14" />
                <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--deep-green)] text-white shadow-lg shadow-green-900/16">
                  <Icon size={26} />
                </div>
                <h3 className="relative mt-5 text-xl font-black text-[var(--text-dark)]">
                  {service.title}
                </h3>
                <p className="relative mt-3 leading-8 text-zinc-600">
                  {service.description}
                </p>
              </motion.article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
