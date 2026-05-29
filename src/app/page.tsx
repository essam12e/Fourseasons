import { readdir } from "node:fs/promises";
import path from "node:path";
import About from "@/components/About";
import BeforeAfter from "@/components/BeforeAfter";
import Contact from "@/components/Contact";
import FloatingWhatsApp from "@/components/FloatingWhatsApp";
import Footer from "@/components/Footer";
import Gallery from "@/components/Gallery";
import Header from "@/components/Header";
import Hero from "@/components/Hero";
import Products from "@/components/Products";
import QuoteForm from "@/components/QuoteForm";
import Sectors, { WhyUs } from "@/components/Sectors";
import Services from "@/components/Services";
import {
  galleryAltByIndex,
  galleryPlaceholders,
  type GalleryImage,
} from "@/data/gallery";

const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

async function getPublicImagePaths(folder: "gallery" | "products") {
  const imageDir = path.join(process.cwd(), "public", "images", folder);

  try {
    const entries = await readdir(imageDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .filter((entry) => imageExtensions.has(path.extname(entry.name).toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => `/images/${folder}/${entry.name}`);
  } catch {
    return [];
  }
}

async function getGalleryImages(): Promise<GalleryImage[]> {
  const imagePaths = await getPublicImagePaths("gallery");

  if (!imagePaths.length) {
    return galleryPlaceholders;
  }

  return imagePaths.map((src, index) => ({
    src,
    alt:
      galleryAltByIndex[index] ??
      "صورة من موقع شركة أربع مواسم للتجارة المحدودة",
    title: `صورة الشركة ${index + 1}`,
  }));
}

export default async function Home() {
  const galleryImages = await getGalleryImages();
  const productImages = await getPublicImagePaths("products");
  const actualImages = galleryImages.filter((image) => image.src);
  const mainCompanyImage = actualImages[0];

  return (
    <>
      <Header />
      <main>
        <Hero heroImage={mainCompanyImage} />
        <About image={actualImages[1] ?? mainCompanyImage} />
        <Services />
        <Products productImages={productImages} />
        <Sectors />
        <BeforeAfter />
        <WhyUs />
        <Gallery images={galleryImages} />
        <QuoteForm />
        <Contact />
      </main>
      <Footer />
      <FloatingWhatsApp />
    </>
  );
}
