import { useSaveDashboard } from "@/features/dashboards/api/useSaveDashboard";
import { ErrorNotice } from "@/components/ErrorNotice";
import { toApiError, type ApiError } from "@/lib/api";
import { TimeRangePicker } from "./TimeRangePicker";
import { useState, type ReactNode } from "react";
import type {
  Dashboard,
  DashboardTheme,
  TimeRangeKey,
} from "@/features/dashboards/api/types";
import {
  Alert,
  Button,
  Input,
  Modal,
  SearchSelect,
  TextArea,
} from "@kosmeo-ui/react";

const Failure = ({
  error,
  noun,
  taken,
}: {
  error: ApiError | null;
  noun: string;
  taken?: string;
}) =>
  error?.status === 409 ? (
    <Alert variant="warning">
      {taken ?? `You already have a ${noun} with this name.`}
    </Alert>
  ) : (
    <ErrorNotice error={error} />
  );

const FormModal = ({
  title,
  submitLabel,
  busy,
  disabled,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  busy: boolean;
  disabled?: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) => (
  <Modal
    show
    title={title}
    onClose={onClose}
    dismissible={!busy}
    footerButtons={[
      <Button
        key="cancel"
        variant="secondary"
        fullWidth={false}
        disabled={busy}
        onClick={onClose}
      >
        Cancel
      </Button>,
      <Button
        key="submit"
        fullWidth={false}
        isLoading={busy}
        disabled={busy || disabled}
        onClick={onSubmit}
      >
        {submitLabel}
      </Button>,
    ]}
  >
    <div className="z-my-form">{children}</div>
  </Modal>
);

interface NameDialogProps {
  title: string;
  submitLabel: string;
  /** What a name clash is about: "dashboard", "saved panel". */
  noun: string;
  initialName?: string;
  /** The longest name the server takes; 100 unless said. */
  maxLength?: number;
  /** What a 409 says, when not that the caller has a `noun` of this name. */
  taken?: string;
  /** Ask for a description too. */
  withDescription?: boolean;
  onSubmit: (value: { name: string; description: string }) => Promise<unknown>;
  onClose: () => void;
}

/** A name (and a description): new, copy, "Save as saved panel" and a tab's name. */
export const NameDialog = ({
  title,
  submitLabel,
  noun,
  initialName = "",
  maxLength = 100,
  taken,
  withDescription = false,
  onSubmit,
  onClose,
}: NameDialogProps) => {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ name: name.trim(), description });
      onClose();
    } catch (err) {
      setError(toApiError(err));
      setBusy(false);
    }
  };
  return (
    <FormModal
      title={title}
      submitLabel={submitLabel}
      busy={busy}
      disabled={name.trim() === ""}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Input
        label="Name"
        value={name}
        max={maxLength}
        onChange={(e) => setName(e.target.value)}
      />
      {withDescription && (
        <TextArea
          label="Description"
          value={description}
          max={2000}
          onChange={(e) => setDescription(e.target.value)}
        />
      )}
      <Failure error={error} noun={noun} taken={taken} />
    </FormModal>
  );
};

interface TabOption {
  id: string;
  name: string;
}

/** "Move to tab": one of the dashboard's other tabs, chosen by name. */
export const MoveToTabDialog = ({
  panelTitle,
  tabs,
  onSubmit,
  onClose,
}: {
  panelTitle: string;
  /** The tabs it may move to: every one but its own. */
  tabs: TabOption[];
  onSubmit: (tabId: string) => Promise<unknown>;
  onClose: () => void;
}) => {
  const [tab, setTab] = useState<TabOption | null>(tabs[0] ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const submit = async () => {
    if (!tab) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(tab.id);
      onClose();
    } catch (err) {
      setError(toApiError(err));
      setBusy(false);
    }
  };
  return (
    <FormModal
      title="Move to tab"
      submitLabel="Move"
      busy={busy}
      disabled={!tab}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <p>
        Move &ldquo;{panelTitle}&rdquo; to another tab. It goes in the first
        free place there.
      </p>
      <SearchSelect<TabOption>
        label="Tab"
        value={tab}
        options={tabs}
        getOptionLabel={(t) => t.name}
        getOptionKey={(t) => t.id}
        onSelect={(t) => setTab(t)}
      />
      <ErrorNotice error={error} />
    </FormModal>
  );
};

interface ThemeOption {
  value: DashboardTheme;
  label: string;
}

const THEMES: ThemeOption[] = [
  { value: "auto", label: "Follow the screen" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** A dashboard's name, description, default time range, auto-refresh and display theme. */
export const DashboardDetailsDialog = ({
  dashboard,
  onClose,
}: {
  dashboard: Dashboard;
  onClose: () => void;
}) => {
  const save = useSaveDashboard(dashboard.id);
  const [name, setName] = useState(dashboard.name);
  const [description, setDescription] = useState(dashboard.description);
  const [timeRange, setTimeRange] = useState<TimeRangeKey | null>(
    dashboard.timeRange
  );
  const [refresh, setRefresh] = useState(
    dashboard.refreshSeconds === null ? "" : String(dashboard.refreshSeconds)
  );
  const [theme, setTheme] = useState<DashboardTheme>(dashboard.theme);
  const seconds = refresh.trim() === "" ? null : Number(refresh);
  const badRefresh = seconds !== null && !Number.isInteger(seconds);

  const submit = () =>
    save.mutate(
      {
        name: name.trim(),
        description,
        timeRange: timeRange,
        refreshSeconds: seconds,
        theme,
      },
      { onSuccess: onClose }
    );

  return (
    <FormModal
      title="Edit details"
      submitLabel="Save"
      busy={save.isPending}
      disabled={name.trim() === "" || badRefresh}
      onSubmit={submit}
      onClose={onClose}
    >
      <Input
        label="Name"
        value={name}
        max={100}
        onChange={(e) => setName(e.target.value)}
      />
      <TextArea
        label="Description"
        value={description}
        max={2000}
        onChange={(e) => setDescription(e.target.value)}
      />
      <TimeRangePicker
        label="Default time range"
        value={timeRange}
        onChange={setTimeRange}
      />
      <Input
        label="Refresh every (seconds, empty for never)"
        type="number"
        min={60}
        value={refresh}
        onChange={(e) => setRefresh(e.target.value)}
      />
      <SearchSelect<ThemeOption>
        label="Display theme"
        value={THEMES.find((t) => t.value === theme)!}
        options={THEMES}
        getOptionLabel={(t) => t.label}
        getOptionKey={(t) => t.value}
        onSelect={(t) => setTheme(t.value)}
      />
      <Failure error={save.error} noun="dashboard" />
    </FormModal>
  );
};
