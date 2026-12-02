// src/lib/branch-config.ts
//
// Single place for the store details printed on receipts.
//
// The branch records coming from the API only carry { name, phone, address },
// so GSTIN / state / state code live here, keyed by branch. Any phone/address
// present on the branch record still overrides the values below.

export interface BranchInfo {
  name: string;
  gstin: string;
  state: string;
  stateCode: string;
  phone?: string;
  address?: string;
}

/**
 * Branch used when nothing else can be resolved.
 * NOTE: verify "HILTE" vs "HILITE" spelling in `address` with the shop owner —
 * the existing code used both spellings in different files.
 */
export const DEFAULT_BRANCH: BranchInfo = {
  name: "SHAASHOPY CHEMMAD",
  gstin: "32AFJFS9358F2ZM",
  state: "Kerala",
  stateCode: "32",
  phone: "+91 9292254549",
  address: "1st Floor, Hilte Country Side, Chemmad",
};

export const BRANCHES: BranchInfo[] = [
  DEFAULT_BRANCH,
  {
    name: "SHAASHOPY HILITE MALL",
    gstin: "32AFJFS9358F1ZN",
    state: "Kerala",
    stateCode: "32",
    phone: "+91 9847640052",
    address: "2nd Floor, Hilite Mall, Calicut",
  },
];

type BranchLike =
  | string
  | {
      name?: string | null;
      address?: string | null;
      phone?: string | null;
      gstin?: string | null;
      state?: string | null;
      stateCode?: string | null;
    }
  | null
  | undefined;

const normalize = (v: unknown) => String(v ?? "").trim().toLowerCase();

function matchConfig(haystack: string): BranchInfo {
  const h = normalize(haystack);
  if (!h) return DEFAULT_BRANCH;

  // Prefer a config whose distinctive words appear in the input.
  for (const branch of BRANCHES) {
    const words = normalize(branch.name)
      .split(/\s+/)
      .filter((w) => w.length > 3);
    if (words.some((w) => h.includes(w))) return branch;
  }

  // Address / free text hints.
  if (h.includes("hilite") || h.includes("calicut") || h.includes("mall")) {
    return BRANCHES[1] ?? DEFAULT_BRANCH;
  }
  return DEFAULT_BRANCH;
}

/**
 * Turn a branch name (or a branch record) into complete receipt header data.
 * Never throws: unknown branches fall back to DEFAULT_BRANCH.
 */
export function resolveBranch(branch?: BranchLike): BranchInfo {
  if (!branch) return DEFAULT_BRANCH;

  if (typeof branch === "string") {
    const base = matchConfig(branch);
    const name = branch.trim();
    return name ? { ...base, name } : base;
  }

  const base = matchConfig(
    [branch.name, branch.address].filter(Boolean).join(" "),
  );

  const name = branch.name?.trim();
  const address = branch.address?.trim();
  const phone = branch.phone?.trim();
  const gstin = branch.gstin?.trim();

  return {
    ...base,
    name: name || base.name,
    address: address || base.address,
    phone: phone || base.phone,
    gstin: gstin || base.gstin,
    state: branch.state?.trim() || base.state,
    stateCode: branch.stateCode?.trim() || base.stateCode,
  };
}
