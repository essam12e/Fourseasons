"use client";

import { Apple, Carrot, PackageCheck, Sparkles } from "lucide-react";
import { motion } from "framer-motion";
import Image from "next/image";
import { products } from "@/data/products";

const icons = [Carrot, Apple, PackageCheck, Sparkles];

const accentClasses: Record<string, string> = {
  green: "from-[var(--primary-green)] to-[var(--deep-green)]",
  yellow: "from-[var(--yellow)] to-[var(--orange)]",
  blue: "from-[var(--sky-blue)] to-[var(--deep-green)]",
  orange: "from-[var(--orange)] to-[var(--yellow)]",
};

type ProductsProps = {
  productImages?: string[];
};

export default function Products({ productImages = [] }: ProductsProps) {
  return (
    <section id="products" className="section-padding bg-white">
      <div className="container-shell">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <span className="section-kicker">المنتجات</span>
            <h2 className="section-title mt-5">تصنيفات واضحة لطلبات متنوعة</h2>
          </div>
          <p className="section-lead max-w-xl">
            خضار وفواكه ومواد غذائية يتم تجهيزها حسب احتياج المطاعم والفنادق
            والمقاهي والمتاجر.
          </p>
        </div>

        <div className="mt-12 grid gap-5 lg:grid-cols-4">
          {products.map((product, index) => {
            const Icon = icons[index] ?? PackageCheck;
            return (
              <motion.article
                key={product.title}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ delay: index * 0.07, duration: 0.52 }}
                className="group overflow-hidden rounded-[30px] border border-zinc-100 bg-[var(--background)] shadow-lg shadow-green-900/6 transition hover:-translate-y-2 hover:shadow-2xl hover:shadow-green-900/12"
              >
                <div
                  className={`relative h-44 overflow-hidden bg-gradient-to-br ${accentClasses[product.accent]}`}
                >
                  {productImages[index] ? (
                    <Image
                      src={productImages[index]}
                      alt={`صورة ${product.title}`}
                      fill
                      sizes="(max-width: 1024px) 92vw, 280px"
                      className="object-cover transition duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <>
                      <div className="absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(255,255,255,0.36),transparent_22%),radial-gradient(circle_at_75%_78%,rgba(255,255,255,0.25),transparent_25%)]" />
                      <Icon
                        className="absolute bottom-6 right-6 text-white"
                        size={56}
                      />
                    </>
                  )}
                </div>
                <div className="p-6">
                  <h3 className="text-xl font-black text-[var(--deep-green)]">
                    {product.title}
                  </h3>
                  <p className="mt-3 min-h-[104px] leading-8 text-zinc-600">
                    {product.description}
                  </p>
                </div>
              </motion.article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
