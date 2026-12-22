import { Link } from "@tanstack/react-router";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/shell/page-header";

export default function Gallery() {
  return (
    <>
      <PageHeader title="Gallery" aside="Every part, in every state." />
      <Link
        to="/gallery/sample-overview"
        className={buttonClass({ variant: "primary" })}
      >
        Open the sample Overview
      </Link>
    </>
  );
}
