"use client";

import Image from "next/image";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";

import { statusLabels, type Order, type OrderStatus } from "@/src/types/order";
import { filterOrders } from "./filterOrders";
import { FilterSelect } from "@/src/components/orders/filterSelect";
import { StatusBadge } from "@/src/components/orders/statusBadge";
import { StatCard } from "@/src/components/orders/statCard";

const ITEMS_PER_PAGE = 6;

const eur = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon" });

export function OrderHistory({ orders }: { orders: Order[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | OrderStatus>("all");
  const [dateFilter, setDateFilter] = useState({ period: "all", now: 0 });
  const [page, setPage] = useState(1);

  const totalOrders = orders.length;
  const totalCompleted = orders.filter((order) => order.status === "completed").length;
  const totalPaid = orders
    .filter((order) => order.status === "completed" || order.status === "paid")
    .reduce((sum, order) => sum + order.total, 0);

  const filteredOrders = useMemo(
    () => filterOrders(orders, search, statusFilter, dateFilter.period, dateFilter.now),
    [orders, search, statusFilter, dateFilter],
  );

  const totalPages = Math.max(
    1,
    Math.ceil(filteredOrders.length / ITEMS_PER_PAGE),
  );

  const paginatedOrders = filteredOrders.slice(
    (page - 1) * ITEMS_PER_PAGE,
    page * ITEMS_PER_PAGE,
  );

  return (
    <div>
      <header className="mb-8">
        <h1 className="text-4xl font-bold text-neon-white lg:text-5xl">
          Your orders
        </h1>

        <p className="mt-1 text-sm text-neon-gray lg:text-base">
          Your checkout history{process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith("pk_test_") && " · Test mode"}
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="TOTAL ORDERS"
          value={totalOrders.toString()}
          color="pink"
          iconSrc="/pink-paper.svg"
        />

        <StatCard
          label="TOTAL COMPLETED"
          value={totalCompleted.toString()}
          color="green"
          iconSrc="/green-check.svg"
        />

        <StatCard
          label="TOTAL PAID"
          value={eur.format(totalPaid / 100)}
          color="orange"
          iconSrc="/yellow-card.svg"
        />
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Image
            src="/lupa-searchbar.svg"
            alt=""
            width={16}
            height={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
          />

          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            aria-label="Search orders"
            placeholder="search by order number or game name"
            className="
                    h-11
                    w-full
                    rounded-md
                    border
                    border-neon-gray/40
                    bg-black
                    pl-10
                    pr-4
                    text-sm
                    text-neon-white
                    placeholder:text-neon-gray
                    outline-none
                    focus:border-neon-pink
                  "
          />
        </div>

        <FilterSelect
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value as "all" | OrderStatus);
            setPage(1);
          }}
          options={[
            { value: "all", label: "All statuses" },
            ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
          ]}
        />

        <FilterSelect
          value={dateFilter.period}
          onChange={(value) => {
            setDateFilter({ period: value, now: Date.now() });
            setPage(1);
          }}
          options={[
            { value: "all", label: "All dates" },
            { value: "7d", label: "Last 7 days" },
            { value: "30d", label: "Last 30 days" },
            { value: "90d", label: "Last 90 days" },
          ]}
        />
      </div>

      <div className="mt-6 rounded-xl bg-neon-gradient p-[1.5px]">
        <div className="overflow-hidden rounded-xl bg-black">
          <div className="overflow-x-auto">
            <table className="w-full min-w-175 border-collapse text-left">
              <thead>
                <tr className="border-b border-neon-gray/30 text-xs font-bold tracking-wide text-neon-gray">
                  <th className="px-5 py-4">ORDER</th>
                  <th className="px-5 py-4">DATE</th>
                  <th className="px-5 py-4">ITEMS</th>
                  <th className="px-5 py-4">TOTAL</th>
                  <th className="px-5 py-4">STATUS</th>
                  <th className="px-5 py-4 text-right">ACTION</th>
                </tr>
              </thead>

              <tbody>
                {paginatedOrders.length > 0 ? (
                  paginatedOrders.map((order, index) => (
                    <Fragment key={order.id}>
                      <tr
                        className={
                          index !== paginatedOrders.length - 1
                            ? "border-b border-neon-gray/10"
                            : ""
                        }
                      >
                        <td className="px-5 py-4 text-sm font-medium text-neon-white">
                          #{order.id.slice(-8)}
                        </td>

                        <td className="px-5 py-4 text-sm text-neon-gray">
                          {date.format(order.createdAt)}
                        </td>

                        <td className="px-5 py-4 text-sm text-neon-white">
                          {order.items.map((item) => item.quantity + " × " + item.name).join(", ")}
                        </td>

                        <td className="px-5 py-4 text-sm font-medium text-neon-white">
                          {eur.format(order.total / 100)}
                        </td>

                        <td className="px-5 py-4">
                          <StatusBadge status={order.status} />
                        </td>

                        <td className="px-5 py-4 text-right">
                          <button
                            type="button"
                            aria-expanded={expanded === order.id}
                            onClick={() => setExpanded(expanded === order.id ? null : order.id)}
                            className="
                                    rounded-md
                                    border
                                    border-neon-pink
                                    px-4
                                    py-2
                                    text-xs
                                    font-bold
                                    text-neon-pink
                                    transition-colors
                                    hover:bg-neon-pink/10
                                  "
                          >
                            {expanded === order.id ? "Hide details" : "View details"}
                          </button>
                        </td>
                      </tr>
                      {expanded === order.id && (
                        <tr className="border-b border-neon-gray/10">
                          <td colSpan={6} className="px-5 py-4 text-sm text-neon-gray">
                            <p className="mb-2">Order #{order.id}</p>
                            {order.items.map((item, i) => (
                              <p key={i}>
                                {item.quantity} × {item.name} ({item.platform}) · {eur.format(item.unitSalePrice / 100)} each
                              </p>
                            ))}
                            {order.status === "completed" && (
                              <Link href="/profile/mygames" className="mt-2 inline-block text-neon-pink">
                                My Games
                              </Link>
                            )}
                            {order.status === "paid" && <p>Payment confirmed. Do not pay again.</p>}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-12 text-center text-sm text-neon-gray"
                    >
                      {orders.length ? "No orders match your search." : "You have no orders yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-neon-gray/20 px-5 py-4">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="
                      flex
                      h-9
                      w-9
                      items-center
                      justify-center
                      rounded-md
                      border
                      border-neon-pink
                      text-neon-pink
                      transition-colors
                      hover:bg-neon-pink/10
                      disabled:cursor-not-allowed
                      disabled:opacity-30
                      disabled:hover:bg-transparent
                    "
            >
              ‹
            </button>

            {Array.from({ length: Math.min(5, totalPages) }, (_, i) =>
              Math.max(1, Math.min(page - 2, totalPages - 4)) + i,
            ).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPage(p)}
                className={`
                        flex
                        h-9
                        w-9
                        items-center
                        justify-center
                        rounded-md
                        border
                        text-sm
                        font-bold
                        transition-colors
                        ${
                          p === page
                            ? "border-neon-pink bg-neon-gradient text-neon-white"
                            : "border-neon-gray/40 text-neon-gray hover:border-neon-pink hover:text-neon-white"
                        }
                      `}
              >
                {p}
              </button>
            ))}

            <button
              type="button"
              disabled={page === totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="
                      flex
                      h-9
                      w-9
                      items-center
                      justify-center
                      rounded-md
                      border
                      border-neon-pink
                      text-neon-pink
                      transition-colors
                      hover:bg-neon-pink/10
                      disabled:cursor-not-allowed
                      disabled:opacity-30
                      disabled:hover:bg-transparent
                    "
            >
              ›
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
