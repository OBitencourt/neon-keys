"use client";

import Image from "next/image";

interface ProfileContentProps {
  initialName: string;
  initialEmail: string;
  initialImage: string | null;
  memberSince: string;
}

export default function ProfileContent({
  initialName,
  initialEmail,
  initialImage,
  memberSince,
}: ProfileContentProps) {
  return (
    <div>
      <header className="mb-6">
        <h1 className="text-4xl font-bold text-neon-white lg:text-5xl">
          Your profile
        </h1>

        <p className="mt-1 text-sm text-neon-gray lg:text-base">
          Profile editing and password changes are currently unavailable.
        </p>
      </header>

      <section className="rounded-xl bg-neon-gradient p-[1.5px]">
        <div className="flex flex-col gap-5 rounded-xl bg-black p-5 sm:flex-row sm:items-center sm:justify-between lg:p-6">
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 shrink-0 rounded-full bg-neon-gradient p-0.5">
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-neon-gray">
                {initialImage ? (
                  <Image
                    src={initialImage}
                    alt={initialName}
                    fill
                    sizes="64px"
                    referrerPolicy="no-referrer"
                    className="object-cover"
                  />
                ) : (
                  <span className="text-3xl">🦊</span>
                )}
              </div>
            </div>

            <div>
              <h2 className="text-lg font-bold text-neon-white lg:text-xl">
                {initialName}
              </h2>

              <p className="mt-1 text-xs text-neon-gray">
                member since {memberSince}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled
            className="flex items-center justify-center gap-3 rounded-lg disabled:opacity-50 bg-neon-gradient p-[1.5px]"
          >
            <span className="flex w-full items-center justify-center gap-3 rounded-lg bg-black px-5 py-2.5 text-sm font-bold text-neon-white opacity-100 transition hover:opacity-30 lg:px-6 lg:py-3 lg:text-base">
              <Image src="/pink-camera.svg" alt="" width={21} height={21} />
              CHANGE PHOTO
            </span>
          </button>
        </div>
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="rounded-xl bg-neon-gradient p-[1.5px]">
          <div className="rounded-xl bg-black p-6">
            <h2 className="text-base font-bold text-neon-white lg:text-lg">
              Personal information
            </h2>

            <div className="mt-5 flex flex-col gap-4">
              <ProfileInput label="Name" value={initialName} />
              <ProfileInput label="Email address" value={initialEmail} />
              <ProfileInput label="Date of birth" type="date" />
            </div>

            <div className="mb-10 mt-5 grid grid-cols-2 gap-4">
              <button
                type="button"
                disabled
                className="disabled:opacity-50 disabled:cursor-not-allowed rounded-lg bg-neon-gradient p-[1.5px]"
              >
                <span className="flex w-full items-center justify-center rounded-lg bg-black px-4 py-2.5 text-sm font-medium text-neon-white transition-colors hover:bg-neon-white/5">
                  CANCEL
                </span>
              </button>
              <button
                type="button"
                disabled
                className="disabled:opacity-50 disabled:cursor-not-allowed rounded-lg bg-neon-gradient px-4 py-2.5 text-sm font-bold text-neon-white transition-opacity hover:opacity-90"
              >
                SAVE CHANGES
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-xl bg-neon-gradient p-[1.5px]">
          <div className="rounded-xl bg-black p-6">
            <h2 className="text-base font-bold text-neon-white lg:text-lg">
              Change Password
            </h2>

            <div className="mt-5 flex flex-col gap-4">
              <ProfileInput label="Current password" type="password" />
              <ProfileInput label="New Password" type="password" />
              <ProfileInput label="Confirm password" type="password" />
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                disabled
                className="disabled:opacity-50 disabled:cursor-not-allowed mb-4 mt-5 rounded-lg bg-neon-gradient p-[1.5px]"
              >
                <span className="flex items-center justify-center gap-2 rounded-lg bg-black px-5 py-2.5 text-sm font-semibold text-neon-white transition-colors hover:bg-neon-white/5">
                  UPDATE PASSWORD
                </span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function ProfileInput({
  label,
  value = "",
  type = "text",
}: {
  label: string;
  value?: string;
  type?: string;
}) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-sm text-neon-white">{label}</span>

      <input
        type={type}
        value={value}
        disabled
        className="w-full cursor-not-allowed rounded-md border border-neon-gray bg-black px-3 py-2.5 text-sm text-neon-white opacity-50"
      />
    </label>
  );
}
