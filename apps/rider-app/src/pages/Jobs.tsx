import React from "react";
import { Card, StatusBadge } from "@laundrygo/ui";
import { OrderStatus } from "@laundrygo/shared";
import { RIDER_ACTIVE_STATUSES } from "../lib/leg";

interface JobsProps {
  jobs: any[];
  activeJobId: string | null;
  onSelect: (orderId: string) => void;
}

/**
 * Job history plus a way back into whichever job is live.
 *
 * The active job is rendered by ActiveJob, so this list is mostly a record of past
 * work — but a rider juggling two orders needs a way to switch, hence onSelect.
 */
export default function Jobs({ jobs, activeJobId, onSelect }: JobsProps) {
  if (jobs.length === 0) {
    return (
      <Card className="p-8 text-center">
        <p className="text-gray-700 font-medium mb-1">No jobs yet</p>
        <p className="text-sm text-gray-500">
          Go online and you'll be assigned the nearest pickup automatically.
        </p>
      </Card>
    );
  }

  const live = jobs.filter((j) => RIDER_ACTIVE_STATUSES.includes(j.status as OrderStatus));
  const past = jobs.filter((j) => !RIDER_ACTIVE_STATUSES.includes(j.status as OrderStatus));

  return (
    <div className="flex flex-col gap-6 pb-4">
      {live.length > 0 && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-2">
            In progress ({live.length})
          </h3>
          <div className="flex flex-col gap-2">
            {live.map((job) => (
              <JobRow
                key={job._id}
                job={job}
                isActive={job._id === activeJobId}
                onSelect={onSelect}
              />
            ))}
          </div>
        </section>
      )}

      {past.length > 0 && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-2">
            Completed ({past.length})
          </h3>
          <div className="flex flex-col gap-2">
            {past.map((job) => (
              <JobRow key={job._id} job={job} isActive={false} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function JobRow({
  job,
  isActive,
  onSelect,
}: {
  job: any;
  isActive: boolean;
  onSelect?: (orderId: string) => void;
}) {
  const clickable = Boolean(onSelect);

  return (
    <Card
      className={[
        "p-4",
        clickable ? "cursor-pointer hover:border-yellow-300 transition-colors" : "",
        isActive ? "border-yellow-400 ring-1 ring-yellow-200" : "",
      ].join(" ")}
      onClick={clickable ? () => onSelect!(job._id) : undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-gray-900 truncate">
            {job.customerId?.name ?? "Customer"}
            {isActive && <span className="ml-2 text-xs text-yellow-700 font-semibold">Open</span>}
          </p>
          <p className="text-xs text-gray-500 truncate">{job.pickup?.address}</p>
          <p className="text-xs text-gray-400 mt-1">
            {new Date(job.createdAt).toLocaleString()} · KES {job.price}
          </p>
        </div>
        <StatusBadge status={job.status} />
      </div>
    </Card>
  );
}
