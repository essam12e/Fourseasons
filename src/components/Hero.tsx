"use client";

import Image from "next/image";
import { ArrowLeft, MessageCircle, Sparkles } from "lucide-react";
import { motion } from "framer-motion";
import { brand, heroHighlights } from "@/data/site";
import { type GalleryImage } from "@/data/gallery";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

type HeroProps = {
  heroImage?: GalleryImage;
};

export default function Hero({ heroImage }: HeroProps) {
  const whatsappUrl = buildWhatsAppUrl(
    "مرحبًا، أود التواصل عبر واتساب مع شركة أربع مواسم للتجارة المحدودة."
  );

  return (
    <section
      id="home"
      className="relative isolate overflow-hidden px-0 pb-20 pt-28 sm:pt-32 lg:min-h-screen lg:pb-12"
    >
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(135deg,rgba(93,187,31,0.16),rgba(22,169,214,0.12)_45%,rgba(244,196,0,0.12))]" />
      <div className="absolute right-[7%] top-28 -z-10 h-56 w-56 rounded-full bg-[var(--primary-green)]/18 blur-3xl season-orbit" />
      <div className="absolute bottom-8 left-[8%] -z-10 h-64 w-64 rounded-full bg-[var(--sky-blue)]/20 blur-3xl soft-float" />

      <div className="container-shell grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: "easeOut" }}
          className="max-w-3xl"
        >
          <div className="section-kicker">
            <Sparkles size={16} />
            حلول توريد غذائي للقطاع التجاري
          </div>
          <h1 className="mt-6 text-[clamp(2.45rem,7.2vw,5.6rem)] font-black leading-[1.08] tracking-[0] text-[var(--text-dark)]">
            توريد غذائي موثوق…
            <span className="block bg-[linear-gradient(90deg,var(--deep-green),var(--primary-green),var(--sky-blue))] bg-clip-text text-transparent">
              جودة تصل في وقتها
            </span>
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-9 text-zinc-700 sm:text-xl">
            في {brand.nameAr} نقدم حلول توريد غذائي موثوقة تشمل الخضار، الفواكه،
            والمواد الغذائية المختارة بعناية لخدمة المطاعم، الفنادق، المقاهي،
            شركات الإعاشة، والمتاجر.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <a
              href="#quote"
              className="group inline-flex items-center justify-center gap-2 rounded-full bg-[var(--deep-green)] px-7 py-4 text-base font-extrabold text-white shadow-2xl shadow-green-900/18 transition hover:-translate-y-1 hover:bg-[var(--primary-green)]"
            >
              اطلب عرض سعر
              <ArrowLeft size={19} className="transition group-hover:-translate-x-1" />
            </a>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-green-200 bg-white/84 px-7 py-4 text-base font-extrabold text-[var(--deep-green)] shadow-lg shadow-green-900/8 transition hover:-translate-y-1 hover:border-[var(--primary-green)]"
            >
              <MessageCircle size={19} />
              تواصل عبر واتساب
            </a>
          </div>

          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {heroHighlights.map((item, index) => {
              const Icon = item.icon;
              return (
                <motion.div
                  key={item.title}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15 + index * 0.08, duration: 0.45 }}
                  className="glass-panel rounded-3xl p-4 transition hover:-translate-y-1 hover:shadow-green-900/16"
                >
                  <Icon className="mb-3 text-[var(--primary-green)]" size={24} />
                  <p className="text-sm font-extrabold text-[var(--text-dark)]">
                    {item.title}
                  </p>
                </motion.div>
              );
            })}
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.75, ease: "easeOut" }}
          className="relative mx-auto w-full max-w-[590px]"
        >
          <div className="absolute -right-5 top-10 h-28 w-28 rounded-[34px] bg-[var(--yellow)]/70 blur-xl" />
          <div className="absolute -left-4 bottom-16 h-32 w-32 rounded-full bg-[var(--orange)]/25 blur-2xl" />
          <div className="glass-panel relative overflow-hidden rounded-[36px] p-4">
            <div className="relative aspect-[4/4.45] overflow-hidden rounded-[28px] bg-[linear-gradient(145deg,var(--deep-green),var(--primary-green)_45%,var(--sky-blue))]">
              {heroImage?.src ? (
                <Image
                  src={heroImage.src}
                  alt={heroImage.alt}
                  fill
                  sizes="(max-width: 1024px) 92vw, 520px"
                  className="object-cover"
                  priority
                />
              ) : (
                <div className="absolute inset-0 grid place-items-center p-8 text-center text-white">
                  <div>
                    <div className="mx-auto mb-7 flex h-24 w-24 items-center justify-center rounded-[30px] bg-white/20 text-3xl font-black ring-1 ring-white/25 slow-pulse">
                      4S
                    </div>
                    <p className="text-2xl font-black leading-relaxed">
                      مساحة جاهزة لصورة المقر أو واجهة الشركة
                    </p>
                    <p className="mt-3 text-sm font-semibold text-white/82">
                      ضع الصورة داخل public/images/gallery وسيتم عرضها تلقائيًا.
                    </p>
                  </div>
                </div>
              )}
              <div className="absolute inset-x-4 bottom-4 rounded-[24px] border border-white/30 bg-white/88 p-4 text-[var(--deep-green)] shadow-2xl backdrop-blur">
                <p className="text-sm font-extrabold">توريد منظم لاحتياج يومي ومتكرر</p>
                <p className="mt-1 text-xs font-semibold text-zinc-600">
                  خضار، فواكه، ومواد غذائية للمنشآت التجارية.
                </p>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
