"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { brand, navLinks } from "@/data/site";

export default function Footer() {
  const [logoAvailable, setLogoAvailable] = useState(true);

  return (
    <footer className="bg-[var(--deep-green)] py-10 text-white">
      <div className="container-shell grid gap-8 lg:grid-cols-[1.1fr_0.7fr_0.8fr]">
        <div>
          <div className="flex items-center gap-3">
            <span className="relative flex h-16 w-56 shrink-0 items-center justify-center overflow-hidden rounded-[20px] bg-white sm:w-72">
              {logoAvailable ? (
                <Image
                  src="/logo.png"
                  alt="شعار شركة أربع مواسم للتجارة المحدودة"
                  fill
                  sizes="(max-width: 640px) 224px, 288px"
                  className="object-contain p-2"
                  onError={() => setLogoAvailable(false)}
                />
              ) : (
                <span className="text-xl font-black text-[var(--deep-green)]">
                  4S
                </span>
              )}
            </span>
          </div>
          <p className="mt-5 max-w-md leading-8 text-white/75">
            حلول توريد غذائي موثوقة تشمل الخضار، الفواكه، والمواد الغذائية
            المختارة بعناية لخدمة القطاع التجاري.
          </p>
        </div>

        <div>
          <h3 className="font-black">روابط سريعة</h3>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {navLinks.slice(0, 8).map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm font-bold text-white/72 transition hover:text-white"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>

        <div>
          <h3 className="font-black">بيانات التواصل</h3>
          <div className="mt-4 grid gap-2 text-sm font-bold leading-7 text-white/74">
            <span>الجوال: {brand.phoneDisplay}</span>
            <span>واتساب: {brand.whatsappDisplay}</span>
            <span>{brand.address}</span>
          </div>
        </div>
      </div>
      <div className="container-shell mt-8 border-t border-white/12 pt-6 text-center text-sm font-bold text-white/65">
        © شركة أربع مواسم للتجارة المحدودة. جميع الحقوق محفوظة.
      </div>
    </footer>
  );
}
