// Public settings only. The Supabase URL and anon (publishable) key are safe to publish:
// every table is protected by row-level security and only the two invited members can read or write.
// Never put any secret key or password here.
window.PORTAL_CONFIG = {
  supabaseUrl: "https://xlcnrrtwunvxnjzvcpdy.supabase.co",      // e.g. https://abcdefghijkl.supabase.co
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhsY25ycnR3dW52eG5qenZjcGR5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3Mzk3MDUsImV4cCI6MjExMTMxNTcwNX0.1Mawyjry4pqfY_V3irYOLBzl0uVNv6brqzqT0gBpCKE",     // Project Settings > API > anon / publishable key
  syncMapUrl: "https://peterefritz-lab.github.io/sd-site-map/sync/",
  // Sites counties: the first entry is the default. Each county has its own screening map.
  siteCounties: [
    { slug: "san-diego", name: "San Diego County", mapUrl: "https://peterefritz-lab.github.io/sd-site-map/sync/" },
    { slug: "orange", name: "Orange County", mapUrl: "https://peterefritz-lab.github.io/sd-site-map/oc/" },
    { slug: "san-mateo", name: "San Mateo County", mapUrl: "https://peterefritz-lab.github.io/sd-site-map/bay/" },
    { slug: "santa-clara", name: "Santa Clara County", mapUrl: "https://peterefritz-lab.github.io/sd-site-map/bay/" },
    { slug: "contra-costa", name: "Contra Costa County", mapUrl: "https://peterefritz-lab.github.io/sd-site-map/cc/" },
    { slug: "riverside", name: "Riverside County", mapUrl: "https://peterefritz-lab.github.io/sd-site-map/riverside/" }
  ]
};
