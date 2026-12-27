import "server-only";
import { isIP } from "node:net";
import { productionSeller } from "./account";

import { enebaGraphQL } from "@/src/lib/eneba/client";

type CallbackType =
  | "DECLARED_STOCK_RESERVATION"
  | "DECLARED_STOCK_PROVISION"
  | "DECLARED_STOCK_CANCELLATION";

const REGISTER_CALLBACK = `
  mutation RegisterCallback($input: P_API_RegisterCallbackInput!) {
    P_registerCallback(input: $input) {
      success
    }
  }
`;

export async function registerEnebaCallback(
  type: CallbackType,
  url: string,
) {
  const production = process.env.ENEBA_ENV === "production";
  if (production) {
    productionSeller();
    if (process.env.ENEBA_PROD_CALLBACKS !== "true" || process.env.ENEBA_PROD_OPERATION !== "register" ||
        url !== process.env.ENEBA_PROD_CALLBACK_URL || new URL(url).pathname !== "/api/eneba/declared-stock") {
      throw new Error("Registration disabled");
    }
  } else if (process.env.ENEBA_ENV !== "sandbox" || process.env.VERCEL_ENV === "production") {
    throw new Error("Invalid environment");
  }

  const authorization = production ? process.env.ENEBA_PROD_CALLBACK_TOKEN : process.env.ENEBA_CALLBACK_TOKEN;

  if (!authorization?.trim() || authorization.length > 255 || (production && authorization.length < 32)) {
    throw new Error("Invalid callback authorization");
  }

  const parsedUrl = new URL(url);

  if (
    parsedUrl.protocol !== "https:" ||
    isIP(parsedUrl.hostname.replace(/^\[|\]$/g, "")) ||
    parsedUrl.username || parsedUrl.password ||
    parsedUrl.href.length > 1024 ||
    parsedUrl.search ||
    parsedUrl.hash ||
    !parsedUrl.hostname
  ) {
    throw new Error("Invalid callback URL");
  }

  const response = await enebaGraphQL<{
    P_registerCallback: { success: boolean };
  }>(REGISTER_CALLBACK, {
    input: {
      type,
      url,
      authorization,
    },
  });

  if (!response.P_registerCallback.success) {
    throw new Error(`Failed to register ${type}`);
  }

  return { success: true, type };
}
