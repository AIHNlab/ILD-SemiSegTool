// Hosting options for the ILD tool: Exoscale vs Infomaniak (occasional use).
// Compile: typst compile --font-path backend/lib/ild_report/fonts "reports/Hosting comparison.typ"

#let accent = rgb("#1d3d5c")
#let ink = luma(30)
#let muted = luma(110)
#let good = rgb("#2e7d32")
#let bad = rgb("#b3261e")

#set document(title: "Hosting the ILD tool: Exoscale vs Infomaniak")
#set page(paper: "a4", margin: (x: 18mm, top: 16mm, bottom: 16mm),
  footer: context text(7pt, fill: muted)[Public price pages, provider docs and third-party trackers, December 2026. Confirm before ordering. #h(1fr) page #counter(page).display() of #counter(page).final().first()])
#set text(font: "IBM Plex Sans", size: 8.6pt, fill: ink)
#set par(justify: false, leading: 0.5em)
#show heading.where(level: 1): it => block(above: 10pt, below: 4pt, text(9.5pt, weight: "semibold", fill: accent, it.body))

#let rules(n) = (x, y) => (top: if y == 0 { 0.8pt + ink } else { none },
  bottom: if y == 0 { 0.5pt + ink } else if y == n { 0.8pt + ink } else { 0.25pt + luma(225) })
#let th(t) = text(weight: "bold")[#t]
#let win(t) = text(fill: good, weight: "semibold")[#t]
#let lose(t) = text(fill: bad)[#t]
#let cmp(n, ..rows) = table(columns: (36mm, 1fr, 1fr, 1fr), stroke: rules(n), inset: (x: 3pt, y: 2.6pt), align: left + horizon,
  th[], th[Tool needs], th[Exoscale], th[Infomaniak], ..rows)

#block(below: 9pt, text(15pt, weight: "bold", fill: accent)[Hosting the ILD tool online])
#text(fill: muted)[Exoscale vs Infomaniak · smallest GPU server of each · one month, occasional use]
#v(4pt)
#block(width: 100%, stroke: (top: 0.8pt + ink, bottom: 0.8pt + ink), inset: (y: 5pt))[
  *Recommendation: Exoscale.* More RAM and a faster card; the card is billed only while the server runs.
  #h(6pt) #text(fill: good)[green] = better of the two, #text(fill: bad)[red] = weak point.
]

= Server
#cmp(11,
  [Graphics card], [NVIDIA, CUDA 13], [RTX 3080 Ti], [L4],
  [GPU memory], [≥ 12 GB], [12 GB], win[24 GB],
  [GPU memory speed], [], win[912 GB/s], [300 GB/s],
  [CPU cores], [≥ 4], win[12], [4–16 (flavour)],
  [RAM], [≥ 16 GB], win[56 GB], [8–32 GB (flavour)],
  [System disk], [≈ 100 GB], [chosen freely, up to 1.6 TB NVMe], [50 or 80 GB + extra volumes],
  [Data traffic], [low], [≈ 1 TB / month included], [—],
  [Location], [Switzerland], [Switzerland], [Switzerland],
  [Server control], [full (Docker)], [full (Ubuntu VM)], [full (OpenStack VM)],
  [GPU access], [], [on request to support], [on request to support],
  [Setup effort], [], win[simple], [more steps (OpenStack)],
)

= Billing
#cmp(5,
  [Unit], [], win[per second], [per started hour],
  [Server switched off], [], win[disk + address only], lose[GPU still billed],
  [Fixed web address], [yes], [Elastic IP ≈ €10 / month], [public IPv4, included in estimate],
  [Disk], [], [≈ €10 / month (100 GB)], [estimate],
  [GPU server price], [], [≈ €0.92 / running hour], [from CHF 0.31 / hour, all month],
)

= Price per month (estimate)
#table(columns: (36mm, 1fr, 1fr), stroke: rules(5), inset: (x: 3pt, y: 2.6pt), align: (left, right, right),
  th[Usage], th[Exoscale], th[Infomaniak],
  [20 hours], win[≈ €40], [≈ CHF 235],
  [50 hours], win[≈ €65], [≈ CHF 235],
  [100 hours], win[≈ €110], [≈ CHF 235],
  [250 hours], [≈ €250], [≈ CHF 235],
  [Always on (720 h)], [≈ €680], win[≈ CHF 235],
)
#text(7pt, fill: muted)[Infomaniak: smallest L4 flavour (4 cores, 8 GB RAM); a 16-core / 32 GB flavour, closer to the tool's needs, costs more.
Exoscale: smallest RTX 3080 Ti size (1 card, 12 cores, 56 GB RAM). A server forgotten on costs ≈ €22 / day at Exoscale.]

= Sources
#set text(7pt)
Exoscale: #link("https://www.exoscale.com/gpu/3080ti/")[RTX 3080 Ti] ·
#link("https://www.exoscale.com/gpu/")[GPU overview] ·
#link("https://www.exoscale.com/faq/")[FAQ (stopped servers)] ·
#link("https://exoscale.com/pricing")[pricing] ·
#link("https://community.exoscale.com/academy/intro_prc/")[pricing example] ·
#link("https://www.aiminingco.com/provider/exoscale/rtx-3080-ti")[price tracker] \
Infomaniak: #link("https://docs.infomaniak.cloud/compute/instances/flavors/")[flavours] ·
#link("https://www.infomaniak.com/en/support/faq/2605/public-cloud-how-billing-works")[billing FAQ] ·
#link("https://www.infomaniak.com/en/hosting/public-cloud")[Public Cloud prices] ·
#link("https://www.infomaniak.com/en/hosting/gpu")[GPU Cloud] ·
#link("https://familylehn.com/infomaniak-gpu-hosting")[flavour list (blog)] ·
#link("https://c9group.dev/en/articles/infomaniak-european-cloud-review")[review 2026]
