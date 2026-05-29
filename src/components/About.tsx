"use client";

import Image from "next/image";
import { Building2, Leaf, ShieldCheck } from "lucide-react";
import { motion } from "framer-motion";
import { brand } from "@/data/site";
import { type GalleryImage } from "@/data/gallery";

type AboutProps = {
  image?: GalleryImage;
};

export default function About({ image }: AboutProps) {
  return (
    <section id="about" className="section-padding bg-white">
      <div className="container-shell grid items-center gap-10 lg:grid-cols-[0.92fr_1.08fr]">
        <motion.div
          initial={{ opacity: 0, x: 24 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.6 }}
          className="relative"
        >
          <div className="absolute -right-5 -top-5 h-24 w-24 rounded-full bg-[var(--yellow)]/50 blur-xl" />
          <div className="relative overflow-hidden rounded-[34px] border border-green-100 bg-[var(--background)] p-3 shadow-2xl shadow-green-900/10">
            <div className="relative aspect-[4/3] overflow-hidden rounded-[26px] bg-white">
              {image?.src ? (
                <Image
                  src={image.src}
                  alt={image.alt}
                  fill
                  sizes="(max-width: 1024px) 92vw, 520px"
                  className="object-cover"
                />
              ) : (
                <div className="grid h-full place-items-center bg-[linear-gradient(135deg,rgba(93,187,31,0.12),rgba(22,169,214,0.14))] p-8 text-center">
                  <div>
                    <Building2 className="mx-auto mb-4 text-[var(--deep-green)]" size={44} />
                    <p className="text-xl font-black text-[var(--deep-green)]">
                      ضع صورة المقر داخل public/images/gallery
                    </p>
                    <p className="mt-3 text-sm font-semibold text-zinc-600">
                      سيتم استخدامها في قسم من نحن والمعرض تلقائيًا.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.6 }}
        >
          <span className="section-kicker">
            <Leaf size={16} />
            من نحن
          </span>
          <h2 className="section-title mt-5">شريك توريد غذائي بعمل واضح ومنظم</h2>
          <p className="section-lead mt-5">
            {brand.nameAr} هي شركة سعودية تعمل في مجال التجارة والتوريد الغذائي،
            وتركز على توفير منتجات غذائية طازجة وذات جودة عالية للقطاع التجاري.
            نسعى إلى بناء شراكات طويلة الأمد مع عملائنا من خلال الالتزام
            بالجودة، سرعة التوريد، والموثوقية في كل طلبية.
          </p>
          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {["تركيز على احتياج المنشآت التجارية", "آلية توريد مرنة وواضحة"].map(
              (item) => (
                <div
                  key={item}
                  className="flex items-center gap-3 rounded-3xl border border-green-100 bg-green-50/70 p-4"
                >
                  <ShieldCheck className="shrink-0 text-[var(--primary-green)]" />
                  <span className="font-extrabold text-[var(--deep-green)]">
                    {item}
                  </span>
                </div>
              )
            )}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
