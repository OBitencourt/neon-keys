
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { db } from "./mongodb";

export const auth = db ? betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,

  trustedOrigins: [
    ...(process.env.VERCEL_ENV === "production" ? [] : [
      "http://localhost:3000",
      "https://neon-keys-git-testes-obitencourts-projects.vercel.app",
    ]),
    process.env.BETTER_AUTH_URL,
  ].filter((origin): origin is string => Boolean(origin)),

  emailAndPassword: {
    enabled: true,
  },

  database: mongodbAdapter(db),

  plugins: [nextCookies()],

  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
    },
  },
}) : {
  api: { getSession: async () => null },
  handler: async () => new Response(null, { status: 503 }),
};
