"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { householdPath, SIGN_IN_PATH } from "@/lib/auth/routes";
import { hasErrorCode } from "@/lib/errors/codes";
import { householdActionError } from "@/lib/household/errors";
import { checkHouseholdName } from "@/lib/household/households";
import { browserTimeZone } from "@/lib/household/today";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";

/** "Create a Household": the person becomes its first Member and lands on its empty board. */
export function CreateHousehold() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const [failed, setFailed] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFailed(null);
    const checked = checkHouseholdName(name);
    if (!checked.ok) {
      setNameError(checked.error);
      document.getElementById("household-name")?.focus();
      return;
    }
    setNameError(undefined);
    setBusy(true);
    // The Household's calendar starts in its creator's time zone (UTC if the browser can't say).
    const timeZone = browserTimeZone();
    const { data, error } = await createClient().rpc(
      "create_household",
      timeZone ? { p_name: checked.name, p_time_zone: timeZone } : { p_name: checked.name },
    );
    if (error || !data) {
      setBusy(false);
      if (hasErrorCode(error, "not_allowed")) return router.replace(SIGN_IN_PATH);
      if (hasErrorCode(error, "invalid_name")) return setNameError(householdActionError(error));
      return setFailed(householdActionError(error));
    }
    router.push(householdPath(data));
  }

  return (
    <section
      aria-labelledby="create-household-title"
      className="flex flex-col gap-4 rounded-xl bg-surface p-5 shadow-card"
    >
      <div className="flex flex-col gap-1">
        <h2 id="create-household-title" className="text-lg leading-[26px] font-bold">
          Create a Household
        </h2>
        <p className="text-muted">
          For the Household you share. Invite the people you live with: everyone in it can invite others too.
        </p>
      </div>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {failed && <FormAlert>{failed}</FormAlert>}
        <Field
          id="household-name"
          label="Household name"
          placeholder="e.g. Flat 2, Elm Street"
          autoComplete="off"
          value={name}
          error={nameError}
          onChange={(e) => {
            setName(e.target.value);
            setNameError(undefined);
          }}
        />
        <div>
          <button type="submit" className={button.primary} disabled={busy}>
            <Icon name="plus" />
            {busy ? "Creating your Household…" : "Create Household"}
          </button>
        </div>
      </form>
    </section>
  );
}
