import type { SavedQuery } from "@/types/savedQueries";
import { useNavigate } from "react-router";
import { savedQueryHref } from "./tabs";
import { toast } from "react-toastify";

/** After a saved query is created: says so, and opens its page. */
export const useOpenSaved = () => {
  const navigate = useNavigate();
  return (saved: SavedQuery) => {
    toast.success(`Saved "${saved.name}".`);
    navigate(savedQueryHref(saved.id));
  };
};
