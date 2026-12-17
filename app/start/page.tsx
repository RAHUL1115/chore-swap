import type { Metadata } from "next";
import { OpenMyHousehold } from "./open-my-household";

export const metadata: Metadata = { title: "Opening your Household · Chore Swap" };

export default function StartPage() {
  return <OpenMyHousehold />;
}
