// This module also runs in the hosting Worker. Keep it free of Node imports.
function literal(value: string) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

// Track the first path immediately (even if the reader leaves before load).
// The app can canonicalize the URL with replaceState while loading the same page.
const navigation = String.raw`
let last;
const current=()=>location.pathname.replace(/\/(index\.html)?$/,"")||"/";
function view(){
  const path=current();
  if(last!==path){page(path,last);last=path}
}
const push=history.pushState;
history.pushState=function(...args){push.apply(this,args);view()};
addEventListener("popstate",view);
addEventListener("load",()=>{last=current()});
addEventListener("pageshow",e=>{if(e.persisted){last=null;view()}});
view();`;

export function generateAnalyticsScript(options: { endpoint: string; siteId?: string }): string {
  const site = options.siteId ? `event.siteId=${literal(options.siteId)};` : "";
  return `<script data-tome-custom>(()=>{
if(window.__tome)return;
const endpoint=${literal(options.endpoint)};
function send(event){
  ${site}
  const body=JSON.stringify(event);
  if(!navigator.sendBeacon?.(endpoint,body))
    fetch(endpoint,{method:"POST",body,keepalive:true}).catch(()=>{});
}
function page(url,last){send({type:"pageview",url,referrer:last?"":document.referrer})}
window.__tome={
  trackSearch:(query,resultsCount)=>send({type:"search",query,resultsCount}),
  trackFeedback:(pageId,rating,comment)=>send({type:"feedback",pageId,rating,comment})
};
${navigation}
})()</script>`.replace(/\n */g, "");
}

export function providerScript(config?: { provider?: string; key?: string }): string {
  if (!config?.key) return "";
  const { provider, key } = config;
  switch (provider) {
    case "custom":
      return generateAnalyticsScript({ endpoint: "https://api.tome.center/api/analytics/event", siteId: key });
    case "plausible": {
      // The current site-specific snippet and the older domain snippet both handle pushState.
      const id = key.replace(/^https:\/\/plausible\.io\/js\//, "").replace(/\.js$/, "");
      if (/^pa-[\w-]+$/.test(id)) {
        return `<script data-tome-provider defer src="https://plausible.io/js/${id}.js"></script>
<script>window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)};
plausible.init=options=>{plausible.o=options||{}};plausible.init()</script>`;
      }
      if (!/^[a-z0-9.-]+$/i.test(key)) throw new Error("Expected a Plausible script ID or domain");
      return `<script data-tome-provider defer data-domain="${key}" src="https://plausible.io/js/script.js"></script>`;
    }
    case "posthog":
      // PostHog's CDN consumes the snippet's init and command queues asynchronously.
      return `<script data-tome-provider>(()=>{
const ph=window.posthog=[];
ph.people=[];
ph.__SV=1;
ph._i=[[${literal(key)},{api_host:"https://us.i.posthog.com",defaults:"2026-08-30",
  capture_pageview:false,autocapture:false,disable_session_recording:true},"posthog"]];
ph.capture=(...args)=>ph.push(["capture",...args]);
function page(){window.posthog.capture("$pageview",{"$current_url":location.href})}
${navigation}
})()</script>
<script async crossorigin="anonymous" src="https://us-assets.i.posthog.com/static/array.js"></script>`;
    default:
      return "";
  }
}
