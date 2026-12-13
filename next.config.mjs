/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false, // the floating N badge sat on top of Logga ut
  experimental: {
    serverActions: { bodySizeLimit: "10mb" }, // receipt uploads
  },
  images: { remotePatterns: [{ protocol: "https", hostname: "**" }] },
};

export default nextConfig;
