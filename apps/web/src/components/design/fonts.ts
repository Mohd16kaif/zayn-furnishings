import { Cormorant_Garamond, Jost } from "next/font/google";

/** Theme fonts shared by the storefront and admin layouts. */
export const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-cormorant",
  display: "swap",
});

export const jost = Jost({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-jost",
  display: "swap",
});

export const themeFontClass = `${cormorant.variable} ${jost.variable}`;

/** Inline no-flash script: applies the stored dark theme before paint. */
export const themeSeedScript = `(function(){try{var t=window.localStorage.getItem("zf-theme")==="dark"?"dark":"light";var r=document.documentElement;if(t==="dark"){r.setAttribute("data-zf-theme","dark");}else{r.removeAttribute("data-zf-theme");}}catch(e){}})();`;

/** Reveals content if the client bundle has not hydrated shortly after load. */
export const motionFallbackScript = `(function(){try{window.setTimeout(function(){try{if(!window.__zfMotionReady){document.documentElement.classList.add("zf-motion-fallback");}}catch(e){}},3000);}catch(e){}})();`;
