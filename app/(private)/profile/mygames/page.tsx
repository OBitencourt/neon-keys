
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/src/lib/auth";
import { connectDB } from "@/src/lib/mongodb";
import { OrderModel } from "@/src/models/order";
import { deliveredOrdersFor } from "@/src/lib/payments/history";
import { RevealKeys } from "@/src/components/checkout/revealKeys";

import Link from "next/link";

import ActivationGuide from "@/src/components/activationGuide";

export default async function MyGamesPage({ searchParams }: {
  searchParams: Promise<{ before?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.id) redirect("/login");
  const { before } = await searchParams;
  await connectDB();
  const purchases = await OrderModel.find({
    ...deliveredOrdersFor(session.user.id),
    ...(typeof before === "string" && /^[a-f\d]{24}$/i.test(before) && { _id: { $lt: before } }),
  }).sort({ _id: -1 }).limit(21).select("_id items.name items.quantity createdAt").lean();

  return (
    <div>
      <header className="mb-8">
        <h1 className="text-4xl font-bold text-neon-white lg:text-5xl">
          My Games
        </h1>

        <p className="mt-1 text-sm text-neon-gray lg:text-base">
          Confirmed purchases{process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith("pk_test_") && " · Test mode"}
        </p>
      </header>

      <div className="flex flex-col gap-4">
        {!purchases.length && <EmptyGames />}
        {purchases.slice(0, 20).map((purchase) => (
          <section key={String(purchase._id)} className="rounded-xl bg-neon-gradient p-[1.5px]">
            <div className="rounded-xl bg-black p-5 text-neon-white">
              <p className="mb-2 text-sm text-neon-gray">{purchase.createdAt.toLocaleDateString("en-GB", { timeZone: "Europe/Lisbon" })}</p>
              {purchase.items.map((item: { name: string; quantity: number }, index: number) => (
                <p key={index}>{item.quantity} × {item.name}</p>
              ))}
              <RevealKeys orderId={String(purchase._id)} />
            </div>
          </section>
        ))}
        {purchases.length > 20 && (
          <Link className="text-neon-pink" href={`/profile/mygames?before=${purchases[19]._id}`}>Older purchases</Link>
        )}
        {before && <Link className="text-neon-pink" href="/profile/mygames">Latest purchases</Link>}
      </div>

      <ActivationGuide />
    </div>
  );
}

function EmptyGames() {
  return (
    <div className="rounded-xl bg-neon-gradient p-[1.5px]">
      <div className="flex flex-col items-center justify-center rounded-xl bg-black px-6 py-16 text-center">
        <h2 className="text-xl font-bold text-neon-white">
          No delivered purchases
        </h2>

        <p className="mt-2 text-sm text-neon-gray">
          Your purchased games and keys will appear here.
        </p>

        <Link
          href="/shop"
          className="mt-6 rounded-lg bg-neon-gradient px-6 py-3 text-sm font-bold text-neon-white transition-opacity hover:opacity-90"
        >
          BROWSE GAMES
        </Link>
      </div>
    </div>
  );
}
