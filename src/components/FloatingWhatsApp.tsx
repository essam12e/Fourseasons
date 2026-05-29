"use client";

import { MessageCircle } from "lucide-react";
import { motion } from "framer-motion";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

export default function FloatingWhatsApp() {
  const whatsappUrl = buildWhatsAppUrl(
    "مرحبًا، أود التواصل مع شركة أربع مواسم للتجارة المحدودة."
  );

  return (
    <motion.a
      href={whatsappUrl}
      target="_blank"
      rel="noreferrer"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.8, duration: 0.45 }}
      className="fixed bottom-5 left-5 z-40 inline-flex h-14 w-14 items-center justify-center rounded-full bg-[var(--primary-green)] text-white shadow-2xl shadow-green-950/25 transition hover:-translate-y-1 hover:bg-[var(--deep-green)]"
      aria-label="تواصل عبر واتساب"
    >
      <MessageCircle size={28} />
    </motion.a>
  );
}
