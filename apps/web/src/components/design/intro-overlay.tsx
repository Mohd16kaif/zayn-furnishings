import { BrandLockup } from "@/components/design/brand-logo";

/*
 * First-visit home intro. The inline script runs before page content paints and
 * only enables the overlay for the home route, non-automated browsers, when
 * reduced motion is not requested, and when sessionStorage is available and
 * has not recorded a visit. `?intro=0` always skips it; `?intro=1` lets checks
 * force past the automated-browser skip while still honouring the other rules.
 */
export const introSeedScript = `(function(){try{var path=window.location.pathname;if(path!=="/"){return;}var params=new URLSearchParams(window.location.search);var mode=params.get("intro");if(mode==="0"){return;}if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches){return;}var ua=navigator.userAgent||"";var automated=/bot|crawl|spider|slurp|bingpreview|facebookexternalhit|headless|playwright|puppeteer|lighthouse/i.test(ua)||navigator.webdriver===true;if(automated&&mode!=="1"){return;}var storage=window.sessionStorage;if(!storage){return;}if(storage.getItem("zf-intro-seen")==="1"){return;}storage.setItem("zf-intro-seen","1");document.documentElement.setAttribute("data-zf-intro","show");window.setTimeout(function(){document.documentElement.removeAttribute("data-zf-intro");},1050);}catch(error){}})();`;

export function IntroOverlay() {
  return (
    <div className="zf-intro" aria-hidden="true">
      <BrandLockup />
    </div>
  );
}
