"use client";

import Image from "next/image";
import Link from "next/link";
import { Menu, MessageCircle, Phone, X } from "lucide-react";
import { motion } from "framer-motion";
import { useState } from "react";
import { brand, navLinks } from "@/data/site";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

export default function Header() {
  const [open, setOpen] = useState(false);
  const [logoAvailable, setLogoAvailable] = useState(true);
  const whatsappUrl = buildWhatsAppUrl(
    "مرحبًا، أود التواصل مع شركة أربع مواسم للتجارة المحدودة."
  );

  const closeMenu = () => setOpen(false);

  return (
    <motion.header
      initial={{ y: -28, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.55, ease: "easeOut" }}
      className="fixed inset-x-0 top-0 z-50 border-b border-white/70 bg-white/82 backdrop-blur-xl"
    >
      <div className="container-shell flex h-20 items-center justify-between gap-4">
        <Link
          href="#home"
          onClick={closeMenu}
          className="flex min-w-0 items-center gap-3"
          aria-label={brand.nameAr}
        >
          <span className="relative flex h-14 w-44 shrink-0 items-center justify-center overflow-hidden rounded-[18px] bg-white shadow-lg shadow-green-900/10 ring-1 ring-green-900/10 sm:w-64">
            {logoAvailable ? (
              <Image
                src="/logo.png"
                alt="شعار شركة أربع مواسم للتجارة المحدودة"
                fill
                sizes="(max-width: 640px) 176px, 256px"
                className="object-contain p-2"
                priority
                onError={() => setLogoAvailable(false)}
              />
            ) : (
              <span className="text-xl font-extrabold text-[var(--deep-green)]">
                4S
              </span>
            )}
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="روابط الموقع">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-full px-3 py-2 text-sm font-bold text-zinc-700 transition hover:bg-green-50 hover:text-[var(--deep-green)]"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <a
            href="#quote"
            className="rounded-full bg-[var(--deep-green)] px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-green-900/15 transition hover:-translate-y-0.5 hover:bg-[var(--primary-green)]"
          >
            اطلب عرض سعر
          </a>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-green-100 bg-white text-[var(--deep-green)] shadow-sm transition hover:-translate-y-0.5 hover:border-[var(--primary-green)] hover:text-[var(--primary-green)]"
            aria-label="واتساب"
          >
            <MessageCircle size={21} />
          </a>
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          <a
            href={`tel:${brand.phoneDisplay}`}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-green-50 text-[var(--deep-green)]"
            aria-label="اتصال"
          >
            <Phone size={19} />
          </a>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--deep-green)] text-white shadow-lg shadow-green-900/18"
            aria-expanded={open}
            aria-label="فتح القائمة"
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>

      {open ? (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="border-t border-green-100 bg-white lg:hidden"
        >
          <nav className="container-shell grid gap-2 py-4" aria-label="روابط الجوال">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={closeMenu}
                className="rounded-2xl px-4 py-3 text-sm font-extrabold text-zinc-800 transition hover:bg-green-50"
              >
                {link.label}
              </Link>
            ))}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <a
                href="#quote"
                onClick={closeMenu}
                className="rounded-2xl bg-[var(--deep-green)] px-4 py-3 text-center text-sm font-extrabold text-white"
              >
                اطلب عرض سعر
              </a>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-green-100 px-4 py-3 text-sm font-extrabold text-[var(--deep-green)]"
              >
                <MessageCircle size={18} />
                واتساب
              </a>
            </div>
          </nav>
        </motion.div>
      ) : null}
    </motion.header>
  );
}
