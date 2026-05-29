"use client";

import Image from "next/image";
import { Maximize2, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import { type GalleryImage } from "@/data/gallery";

type GalleryProps = {
  images: GalleryImage[];
};

export default function Gallery({ images }: GalleryProps) {
  const [activeImage, setActiveImage] = useState<GalleryImage | null>(null);

  return (
    <section id="gallery" className="section-padding bg-white">
      <div className="container-shell">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="section-kicker">الصور</span>
            <h2 className="section-title mt-5">صور من موقع الشركة</h2>
          </div>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {images.map((image, index) => (
            <motion.button
              key={`${image.title}-${index}`}
              type="button"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ delay: index * 0.05, duration: 0.45 }}
              onClick={() => image.src && setActiveImage(image)}
              className="group relative aspect-[4/3] overflow-hidden rounded-[28px] border border-green-100 bg-[var(--background)] text-right shadow-lg shadow-green-900/6 transition hover:-translate-y-2 hover:shadow-2xl hover:shadow-green-900/12"
            >
              {image.src ? (
                <>
                  <Image
                    src={image.src}
                    alt={image.alt}
                    fill
                    sizes="(max-width: 768px) 92vw, (max-width: 1280px) 45vw, 360px"
                    className="object-cover transition duration-500 group-hover:scale-105"
                    loading="lazy"
                  />
                  <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent opacity-90" />
                  <span className="absolute bottom-4 right-4 rounded-full bg-white/90 px-4 py-2 text-sm font-extrabold text-[var(--deep-green)] shadow-lg">
                    {image.title}
                  </span>
                  <span className="absolute left-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-[var(--deep-green)] opacity-0 shadow-lg transition group-hover:opacity-100">
                    <Maximize2 size={18} />
                  </span>
                </>
              ) : (
                <span className="absolute inset-0 grid place-items-center p-6 text-center">
                  <span>
                    <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-white text-[var(--primary-green)] shadow-sm">
                      <Maximize2 size={24} />
                    </span>
                    <span className="block text-xl font-black text-[var(--deep-green)]">
                      أضف صورة الشركة هنا
                    </span>
                    <span className="mt-2 block text-sm font-semibold text-zinc-600">
                      public/images/gallery
                    </span>
                  </span>
                </span>
              )}
            </motion.button>
          ))}
        </div>
      </div>

      <AnimatePresence>
        {activeImage ? (
          <motion.div
            className="fixed inset-0 z-[80] grid place-items-center bg-black/74 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setActiveImage(null)}
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="relative h-[min(78vh,760px)] w-[min(94vw,1060px)] overflow-hidden rounded-[28px] bg-white shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <Image
                src={activeImage.src}
                alt={activeImage.alt}
                fill
                sizes="94vw"
                className="object-contain"
              />
              <button
                type="button"
                onClick={() => setActiveImage(null)}
                className="absolute left-4 top-4 grid h-11 w-11 place-items-center rounded-full bg-white text-[var(--deep-green)] shadow-lg"
                aria-label="إغلاق الصورة"
              >
                <X size={22} />
              </button>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
