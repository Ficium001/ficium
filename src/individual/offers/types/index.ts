/** One of Ficium's offers: a product to ask every bank for. It names no bank and gives no rate, only a bank's reply has one. */
export interface OfferPost {
  id: string;
  category: string;
  /** The code of a product in the catalogue. */
  product: string;
  title: string;
  text: string;
  image?: string;
  /** With an image, shown until it plays. */
  video?: string;
  /** What the image or the video shows. */
  alt?: string;
  /** The photos after the first one (image), in order. */
  more?: { image: string; alt?: string }[];
  /** A loan's example: how much, over how many months. */
  amount?: number;
  term?: number;
}

interface OfferCategory { code: string; label: string }

/** What is on show now, newest first, and the categories in use. */
export interface Offers { categories: OfferCategory[]; posts: OfferPost[] }
