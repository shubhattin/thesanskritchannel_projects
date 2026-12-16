//! Site chrome: header (desktop navigation menu, mobile menu), theme switcher, footer and the
//! route progress bar. Ports of `Header.svelte`, `ThemeSwitcher.svelte`, `Footer.svelte` and
//! `RouteProgress.svelte`.

use topcoat::{
    Result,
    context::Cx,
    icon::{icon, iconify::iconify_icon},
    runtime::{Event, signal},
    view::{View, attributes, component, view},
};

use super::primitives::{popover_content, popover_trigger};
use super::ui::{NAV_LINK, NAV_TRIGGER};

/// `data-topcoat-link`: client-side navigation with hover/focus prefetch.
pub const LINK: &str = "intent";

struct Tool {
    name: &'static str,
    description: &'static str,
    href: &'static str,
    icon_src: &'static str,
}

const TOOLS: [Tool; 4] = [
    Tool {
        name: "Padavali",
        description: "Sanskrit Word Game in Multiple Scripts",
        href: "https://krida.thesanskritchannel.org/padavali",
        icon_src: "/icons/apps/padavali_64.png",
    },
    Tool {
        name: "Svara Darshini",
        description: "Visualize & Practice Vedic Pitch Levels",
        href: "https://svara.thesanskritchannel.org/",
        icon_src: "/icons/apps/svara_64.png",
    },
    Tool {
        name: "Akshara",
        description: "Learn to Read & Write Indian Scripts",
        href: "https://akshara.thesanskritchannel.org/",
        icon_src: "/icons/apps/akshara_64.png",
    },
    Tool {
        name: "Lipi Lekhika",
        description: "Script Transliteration Tool",
        href: "https://lipilekhika.in/",
        icon_src: "/icons/apps/lipi.svg",
    },
];

const MOBILE_LINK: &str =
    "flex items-center gap-2 rounded-lg px-2 py-2.5 font-medium text-primary transition-colors duration-150 hover:bg-accent";

/// The "Contribute" glyph from `app/src/components/icons.ts` (icons8), used by the mobile support link.
const CONTRIBUTE_ICON: &str = r#"<g transform="translate(0.000000,512.000000) scale(0.100000,-0.100000)" stroke="none" fill="currentColor"><path d="M2415 4786 c-201 -47 -377 -179 -513 -386 -104 -157 -138 -289 -129 -495 9 -204 78 -388 211 -565 73 -98 383 -405 598 -593 244 -214 552 -457 596 -471 31 -10 58 5 211 124 430 333 928 801 1054 990 114 173 165 325 174 515 9 206 -25 338 -129 495 -120 182 -276 311 -444 366 -80 26 -102 29 -214 28 -155 0 -227 -17 -375 -89 -80 -38 -128 -70 -177 -114 -36 -34 -71 -61 -76 -61 -6 0 -19 11 -29 25 -32 42 -141 123 -216 159 -40 20 -111 45 -157 56 -111 27 -303 35 -385 16z m350 -171 c148 -40 266 -123 355 -250 29 -41 41 -51 69 -53 31 -3 41 4 120 86 128 133 235 194 401 228 255 51 478 -59 649 -321 66 -101 91 -182 98 -315 10 -185 -36 -343 -149 -512 -120 -179 -621 -648 -1016 -951 l-98 -75 -138 109 c-289 226 -689 587 -862 778 -193 212 -273 414 -261 651 7 133 32 214 98 315 111 171 242 275 402 320 65 19 245 13 332 -10z"/><path d="M1943 2325 c-41 -9 -206 -84 -499 -227 -408 -199 -438 -211 -448 -193 -21 36 -55 65 -78 65 -26 0 -533 -244 -561 -270 -10 -9 -19 -31 -19 -47 -1 -22 96 -231 311 -671 320 -655 324 -662 378 -662 24 0 544 258 559 277 17 23 17 62 -1 93 -8 14 -14 32 -15 40 0 10 54 42 151 90 204 102 173 104 614 -50 322 -113 357 -123 439 -128 52 -3 112 0 145 8 60 13 1615 757 1706 816 63 41 102 91 133 168 21 51 24 72 20 146 -3 71 -9 97 -33 144 -48 96 -143 163 -257 185 -111 20 -142 9 -620 -221 -241 -116 -440 -209 -441 -207 -2 2 -11 29 -20 60 -19 61 -65 133 -112 171 -56 47 -12 30 -841 316 -336 116 -382 125 -511 97z m182 -156 c76 -21 1000 -342 1037 -361 87 -43 123 -167 76 -258 -13 -26 -41 -57 -66 -75 -79 -54 -94 -51 -625 133 -257 89 -479 162 -493 162 -30 0 -74 -41 -74 -69 0 -44 22 -70 79 -92 226 -84 933 -320 975 -325 128 -15 275 63 345 183 8 14 926 457 994 480 122 40 247 -55 247 -189 0 -63 -23 -111 -71 -149 -37 -29 -1539 -759 -1626 -790 -94 -34 -159 -27 -355 40 -95 33 -266 91 -381 130 -114 39 -224 71 -245 71 -68 0 -155 -29 -301 -101 -79 -38 -148 -66 -152 -62 -8 9 -409 830 -409 839 0 3 96 52 213 108 116 57 304 149 417 206 258 128 318 145 415 119z m-985 -926 c144 -296 264 -543 267 -550 6 -15 -336 -188 -348 -176 -9 9 -529 1071 -532 1086 -2 7 324 173 344 176 3 1 124 -241 269 -536z"/></g>"#;

/// Light / Dark / System switcher. The mode is browser-only (localStorage `tsc-site-theme`),
/// applied by the island like `theme-runtime.ts`.
#[component]
pub async fn theme_switcher(cx: &Cx, id: &str) -> Result<impl View> {
    Ok(view! {
        popover_trigger(
            target: id,
            attrs: attributes! {
                class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                aria-label="Change Theme"
            },
            <span class="contents" data-theme-icon="light" hidden="">
                icon(data: iconify_icon!("lucide:sun"), attrs: attributes! { class="size-4" aria-hidden="true" })
            </span>
            <span class="contents" data-theme-icon="dark" hidden="">
                icon(data: iconify_icon!("lucide:moon"), attrs: attributes! { class="size-4" aria-hidden="true" })
            </span>
            <span class="contents" data-theme-icon="system">
                icon(data: iconify_icon!("lucide:sun-moon"), attrs: attributes! { class="size-4" aria-hidden="true" })
            </span>
        )
        popover_content(
            id: id,
            align: Some("end"),
            attrs: attributes! { class="w-36 p-1" },
            for (mode, label) in [("system", "System"), ("light", "Light"), ("dark", "Dark")] {
                <button
                    type="button"
                    data-theme-set=(mode)
                    data-active=(if mode == "system" { "true" } else { "false" })
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[active=true]:bg-accent data-[active=true]:font-medium data-[active=true]:text-accent-foreground data-[active=false]:text-muted-foreground data-[active=false]:hover:bg-accent/50 data-[active=false]:hover:text-foreground"
                >
                    match mode {
                        "light" => { icon(data: iconify_icon!("lucide:sun"), attrs: attributes! { class="size-3.5" aria-hidden="true" }) }
                        "dark" => { icon(data: iconify_icon!("lucide:moon"), attrs: attributes! { class="size-3.5" aria-hidden="true" }) }
                        _ => { icon(data: iconify_icon!("lucide:monitor"), attrs: attributes! { class="size-3.5" aria-hidden="true" }) }
                    }
                    (label)
                </button>
            }
        )
    })
}

#[component]
pub async fn header(cx: &Cx) -> Result<impl View> {
    let mobile_open = signal(cx, || false);
    let tools_open = signal(cx, || false);

    Ok(view! {
        <header class="sticky top-0 z-50 w-full border-b border-border/40 bg-background/80 backdrop-blur-lg">
            <div class="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
                <a href="/" data-topcoat-link=(LINK) class="flex items-center gap-2.5 transition-opacity duration-150 hover:opacity-80">
                    <img src="/icons/tsc_24.png" alt="The Sanskrit Channel" width="24" height="24" class="rounded-sm">
                    <span class="font-heading text-sm font-semibold tracking-tight sm:inline sm:text-base">
                        "The Sanskrit Channel"
                    </span>
                </a>

                <nav class="hidden md:flex md:items-center md:gap-1" aria-label="Main Navigation">
                    <nav
                        aria-label="Main"
                        data-slot="navigation-menu"
                        data-viewport="true"
                        class="group/navigation-menu relative flex max-w-max flex-1 items-center justify-center"
                        @keydown=$(|e: Event| if e.key == "Escape" { tools_open.set(false) })
                    >
                        <ul data-slot="navigation-menu-list" class="group flex flex-1 list-none items-center justify-center gap-1">
                            <li
                                data-slot="navigation-menu-item"
                                data-nav-hover=""
                                class="relative"
                                @pointerenter=$(|e: Event| if e.pointer_type == "mouse" { tools_open.set(true) })
                                @pointerleave=$(|e: Event| if e.pointer_type == "mouse" { tools_open.set(false) })
                            >
                                <button
                                    type="button"
                                    data-slot="navigation-menu-trigger"
                                    :data-state=$(if tools_open.get() { "open" } else { "closed" })
                                    :aria-expanded=$(if tools_open.get() { "true" } else { "false" })
                                    class=(format!("{NAV_TRIGGER} group"))
                                    @click=$(|_e: Event| tools_open.toggle())
                                >
                                    "Tools"
                                    icon(
                                        data: iconify_icon!("lucide:chevron-down"),
                                        attrs: attributes! {
                                            class="relative top-[1px] ms-1 size-3 transition duration-300 group-data-[state=open]:rotate-180"
                                            aria-hidden="true"
                                        }
                                    )
                                </button>
                                // Viewport: bits-ui renders the open item's content inside it,
                                // below the menu, with the zoom animation.
                                <div class="absolute start-0 top-full isolate z-50 flex justify-center pt-1.5" :hidden=$(!tools_open.get())>
                                    <div
                                        data-slot="navigation-menu-viewport"
                                        :data-state=$(if tools_open.get() { "open" } else { "closed" })
                                        class="origin-top-center relative w-full overflow-hidden rounded-md border bg-popover text-popover-foreground shadow data-[state=open]:animate-in data-[state=open]:zoom-in-90 md:w-auto"
                                    >
                                        <div data-slot="navigation-menu-content" class="w-full p-2 pe-2.5 md:w-auto">
                                            <ul class="grid w-[420px] gap-1 p-2 lg:w-[500px] lg:grid-cols-2">
                                                for tool in &TOOLS {
                                                    <li>
                                                        <a
                                                            href=(tool.href)
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            data-slot="navigation-menu-link"
                                                            class=(NAV_LINK)
                                                        >
                                                            <div class="flex items-start gap-3">
                                                                <div class="mt-0.5 flex size-8 shrink-0 overflow-hidden rounded-md bg-primary/10 text-primary">
                                                                    <img src=(tool.icon_src) alt="" width="32" height="32" class="h-full w-full object-contain" aria-hidden="true">
                                                                </div>
                                                                <div class="min-w-0">
                                                                    <div class="flex items-center gap-1 text-sm font-medium">
                                                                        (tool.name)
                                                                        icon(data: iconify_icon!("lucide:external-link"), attrs: attributes! { class="size-3 text-muted-foreground" aria-hidden="true" })
                                                                    </div>
                                                                    <p class="text-xs text-muted-foreground">(tool.description)</p>
                                                                </div>
                                                            </div>
                                                        </a>
                                                    </li>
                                                }
                                            </ul>
                                        </div>
                                    </div>
                                </div>
                            </li>
                            <li data-slot="navigation-menu-item" class="relative">
                                <a href="/texts" data-topcoat-link=(LINK) class=(NAV_TRIGGER)>
                                    icon(data: iconify_icon!("lucide:book-open"), attrs: attributes! { class="mr-1.5 size-3.5 text-primary" aria-hidden="true" })
                                    "Texts"
                                </a>
                            </li>
                            <li data-slot="navigation-menu-item" class="relative">
                                <a href="/lekha" data-topcoat-link=(LINK) class=(NAV_TRIGGER)>
                                    icon(data: iconify_icon!("lucide:pencil"), attrs: attributes! { class="mr-1.5 size-3.5 text-primary" aria-hidden="true" })
                                    "Lekha"
                                </a>
                            </li>
                            <li data-slot="navigation-menu-item" class="relative">
                                <a href="/support" data-topcoat-link=(LINK) class=(NAV_TRIGGER)>
                                    icon(data: iconify_icon!("lucide:heart"), attrs: attributes! { class="mr-1.5 size-3.5 text-primary" aria-hidden="true" })
                                    "Support Us"
                                </a>
                            </li>
                        </ul>
                    </nav>
                </nav>

                <div class="flex items-center gap-2">
                    <div class="hidden md:block">
                        theme_switcher(id: "theme-switcher-desktop")
                    </div>
                    <a href="/support" data-topcoat-link=(LINK) class=(format!("{NAV_TRIGGER} inline-flex md:hidden")) aria-label="Support us">
                        <svg role="img" viewBox="0 0 512.000000 512.000000" class="size-6" fill="currentColor">(topcoat::view::Unescaped::new_unchecked(CONTRIBUTE_ICON))</svg>
                    </a>
                    <button
                        type="button"
                        class="inline-flex items-center justify-center rounded-md p-2 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none md:hidden"
                        :aria-label=$(if mobile_open.get() { "Close Menu" } else { "Open Menu" })
                        :aria-expanded=$(if mobile_open.get() { "true" } else { "false" })
                        aria-controls="mobile-navigation"
                        @click=$(|_e: Event| mobile_open.toggle())
                    >
                        <span class="contents" :hidden=$(!mobile_open.get())>
                            icon(data: iconify_icon!("lucide:x"), attrs: attributes! { class="size-5" aria-hidden="true" })
                        </span>
                        <span class="contents" :hidden=$(mobile_open.get())>
                            icon(data: iconify_icon!("lucide:menu"), attrs: attributes! { class="size-5" aria-hidden="true" })
                        </span>
                    </button>
                </div>
            </div>

            <nav
                id="mobile-navigation"
                class="border-t border-border/40 bg-background md:hidden"
                aria-label="Mobile Navigation"
                style="overscroll-behavior: contain;"
                :hidden=$(!mobile_open.get())
            >
                <div class="max-h-[calc(100dvh-3.5rem)] space-y-1 overflow-y-auto px-4 py-4">
                    <a href="/texts" data-topcoat-link=(LINK) class=(MOBILE_LINK) @click=$(|_e: Event| mobile_open.set(false))>
                        icon(data: iconify_icon!("lucide:book-open"), attrs: attributes! { class="size-4" aria-hidden="true" })
                        "Texts"
                    </a>
                    <a href="/lekha" data-topcoat-link=(LINK) class=(MOBILE_LINK) @click=$(|_e: Event| mobile_open.set(false))>
                        icon(data: iconify_icon!("lucide:pencil"), attrs: attributes! { class="size-4" aria-hidden="true" })
                        "Lekha"
                    </a>
                    <a href="/support" data-topcoat-link=(LINK) class=(MOBILE_LINK) @click=$(|_e: Event| mobile_open.set(false))>
                        icon(data: iconify_icon!("lucide:heart"), attrs: attributes! { class="size-4" aria-hidden="true" })
                        "Support Us"
                    </a>
                    <div class="my-2 border-t border-border/40"></div>
                    <div class="flex items-center justify-between px-2 py-2">
                        <span class="text-sm text-muted-foreground">"Theme"</span>
                        theme_switcher(id: "theme-switcher-mobile")
                    </div>
                    <div class="my-2 border-t border-border/40"></div>
                    <div class="space-y-1">
                        <p class="px-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">"Tools"</p>
                        for tool in &TOOLS {
                            <a
                                href=(tool.href)
                                target="_blank"
                                rel="noopener noreferrer"
                                class="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors duration-150 hover:bg-accent"
                                @click=$(|_e: Event| mobile_open.set(false))
                            >
                                <div class="flex size-8 shrink-0 overflow-hidden rounded-md bg-primary/10 text-primary">
                                    <img src=(tool.icon_src) alt="" width="32" height="32" class="h-full w-full object-contain" aria-hidden="true">
                                </div>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-1 text-sm font-medium">
                                        (tool.name)
                                        icon(data: iconify_icon!("lucide:external-link"), attrs: attributes! { class="size-3 text-muted-foreground" aria-hidden="true" })
                                    </div>
                                    <p class="truncate text-xs text-muted-foreground">(tool.description)</p>
                                </div>
                            </a>
                        }
                    </div>
                </div>
            </nav>
        </header>
    })
}

#[component]
pub async fn footer(cx: &Cx) -> Result<impl View> {
    let year = chrono::Utc::now().format("%Y").to_string();
    let social = "flex size-9 items-center justify-center rounded-lg border border-border/50 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";
    Ok(view! {
        <footer class="border-t border-border/40 bg-card/50">
            <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
                <div class="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
                    <div class="space-y-4">
                        <a href="/" data-topcoat-link=(LINK) class="flex items-center gap-2.5">
                            <img src="/icons/tsc_24.png" alt="" width="24" height="24" class="rounded-sm">
                            <span class="font-heading text-lg font-semibold tracking-tight">"The Sanskrit Channel"</span>
                        </a>
                        <p class="max-w-xs text-sm leading-relaxed text-muted-foreground">
                            "Exploring authentic Sanskrit literature and making ancient treasures accessible, fun, and easy to learn for all."
                        </p>
                    </div>
                    <div class="space-y-4">
                        <h3 class="text-sm font-semibold tracking-wider uppercase">"Quick Links"</h3>
                        <nav aria-label="Footer Quick Links">
                            <ul class="space-y-2.5">
                                for (name, href) in [("Browse Texts", "/texts"), ("Lekha", "/lekha"), ("Tools", "/#tools"), ("Support Us", "/support")] {
                                    <li>
                                        <a href=(href) data-topcoat-link=(LINK) class="text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground">(name)</a>
                                    </li>
                                }
                            </ul>
                        </nav>
                    </div>
                    <div class="space-y-4">
                        <h3 class="text-sm font-semibold tracking-wider uppercase">"Connect"</h3>
                        <nav aria-label="Social Links">
                            <ul class="flex flex-wrap gap-3">
                                <li>
                                    <a href="https://www.youtube.com/@TheSanskritChannel" target="_blank" rel="noopener noreferrer" aria-label="YouTube" class=(social)>
                                        icon(data: iconify_icon!("simple-icons:youtube"), attrs: attributes! { class="size-4" })
                                    </a>
                                </li>
                                <li>
                                    <a href="https://www.instagram.com/thesanskritchannel/" target="_blank" rel="noopener noreferrer" aria-label="Instagram" class=(social)>
                                        icon(data: iconify_icon!("simple-icons:instagram"), attrs: attributes! { class="size-4" })
                                    </a>
                                </li>
                                <li>
                                    <a href="https://x.com/SanskritChannel" target="_blank" rel="noopener noreferrer" aria-label="X (Twitter)" class=(social)>
                                        icon(data: iconify_icon!("simple-icons:x"), attrs: attributes! { class="size-4" })
                                    </a>
                                </li>
                                <li>
                                    <a href="https://github.com/shubhattin/thesanskritchannel_projects" target="_blank" rel="noopener noreferrer" aria-label="GitHub" class=(social)>
                                        icon(data: iconify_icon!("simple-icons:github"), attrs: attributes! { class="size-4" })
                                    </a>
                                </li>
                                <li>
                                    <a href="mailto:thesanskritchannel@gmail.com" aria-label="Email" class=(social)>
                                        icon(data: iconify_icon!("lucide:mail"), attrs: attributes! { class="size-4" })
                                    </a>
                                </li>
                            </ul>
                        </nav>
                    </div>
                </div>
                <div class="mt-10 border-t border-border/40 pt-6">
                    <p class="text-center text-xs text-muted-foreground">
                        "©\u{a0}" (year) " The\u{a0}Sanskrit\u{a0}Channel. All rights reserved."
                    </p>
                </div>
            </div>
        </footer>
    })
}

/// Thin progress bar for client navigations; the island animates it.
#[component]
pub async fn route_progress(cx: &Cx) -> Result<impl View> {
    Ok(view! {
        <div
            id="route-progress"
            class="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[2px]"
            style="opacity: 0; transition: opacity 80ms ease;"
            aria-hidden="true"
        >
            <div
                class="relative h-full w-full origin-left bg-primary shadow-[0_0_8px_var(--primary)]"
                style="transform: scaleX(0); transition: none;"
            >
                <span class="absolute inset-y-0 right-0 w-16 bg-linear-to-r from-transparent to-[oklch(0.97_0.05_95)]"></span>
            </div>
        </div>
    })
}
