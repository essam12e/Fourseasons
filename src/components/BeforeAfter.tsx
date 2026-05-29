"use client";

import { Check, CircleAlert } from "lucide-react";
import { motion } from "framer-motion";
import { afterResults, beforeProblems } from "@/data/site";

export default function BeforeAfter() {
  return (
    <section id="before-after" className="section-padding overflow-hidden">
      <div className="container-shell">
        <div className="mx-auto max-w-4xl text-center">
          <span className="section-kicker">قبل وبعد</span>
          <h2 className="section-title mt-5">
            قبل التعامل مع شركة أربع مواسم للتجارة وبعد التعامل معها
          </h2>
        </div>

        <div className="mt-12 grid gap-5 lg:grid-cols-2" dir="ltr">
          <ComparisonCard
            title="قبل التعامل مع شركة أربع مواسم للتجارة"
            items={beforeProblems}
            icon="alert"
            className="border-red-100 bg-rose-50/90"
            titleClassName="text-rose-900"
            itemClassName="bg-white/76 text-rose-950"
          />
          <ComparisonCard
            title="بعد التعامل مع شركة أربع مواسم للتجارة"
            items={afterResults}
            icon="check"
            className="border-green-100 bg-[linear-gradient(135deg,rgba(93,187,31,0.16),rgba(255,255,255,0.92))]"
            titleClassName="text-[var(--deep-green)]"
            itemClassName="bg-white/84 text-[var(--deep-green)]"
          />
        </div>
      </div>
    </section>
  );
}

type ComparisonCardProps = {
  title: string;
  items: string[];
  icon: "alert" | "check";
  className: string;
  titleClassName: string;
  itemClassName: string;
};

function ComparisonCard({
  title,
  items,
  icon,
  className,
  titleClassName,
  itemClassName,
}: ComparisonCardProps) {
  const Icon = icon === "alert" ? CircleAlert : Check;

  return (
    <motion.article
      initial={{ opacity: 0, y: 26 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.55 }}
      className={`rounded-[34px] border p-5 shadow-xl shadow-green-900/7 sm:p-7 ${className}`}
      dir="rtl"
    >
      <h3 className={`text-2xl font-black leading-snug ${titleClassName}`}>
        {title}
      </h3>
      <div className="mt-6 grid gap-3">
        {items.map((item, index) => (
          <motion.div
            key={item}
            initial={{ opacity: 0, x: icon === "alert" ? -18 : 18 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ delay: index * 0.045, duration: 0.38 }}
            className={`flex items-center gap-3 rounded-2xl p-4 font-bold leading-7 shadow-sm ${itemClassName}`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white shadow-sm">
              <Icon size={18} />
            </span>
            {item}
          </motion.div>
        ))}
      </div>
    </motion.article>
  );
}
