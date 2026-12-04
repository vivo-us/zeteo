import { useOutletContext } from "react-router";
import type { Source } from "@/types/sources";
import type { SourceAccess } from "./access";

export interface SourceContext {
  source: Source;
  access: SourceAccess;
}

/** The source the surrounding `SourceLayout` loaded, and what the caller may do with it. */
export const useSourceContext = () => useOutletContext<SourceContext>();
