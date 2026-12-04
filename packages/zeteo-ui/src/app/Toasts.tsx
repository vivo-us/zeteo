import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useTheme } from "@/lib/theme";

/** The app's one toast container, in the page's theme. */
export const Toasts = () => {
  const { resolvedTheme } = useTheme();
  return (
    <ToastContainer
      position="bottom-right"
      autoClose={4000}
      theme={resolvedTheme}
    />
  );
};
