// The place for the detail drawer (item 13), which has its own address. Until
// then it shows what the row does, and closes back to the same spot.
import { useQuery } from "@tanstack/react-query";
import {
  useCanGoBack,
  useNavigate,
  useParams,
  useRouter,
} from "@tanstack/react-router";
import { MoneyAmount } from "@/components/money-amount";
import { Drawer } from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { api, keys, unwrap } from "@/lib/api";
import { fullDate } from "@/lib/date";

export default function TransactionDetail() {
  const { id } = useParams({ strict: false });
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const detail = useQuery({
    queryKey: [...keys.transactions, "one", id],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/v1/transactions/{id}", {
          signal,
          params: { path: { id: id! } },
        }),
      ),
  });
  return (
    <Drawer
      open
      title={detail.data?.merchant ?? "Transaction"}
      description={detail.data && fullDate(detail.data.date)}
      onOpenChange={(open) => {
        if (open) return;
        if (canGoBack) router.history.back();
        else void navigate({ to: "/transactions", search: true });
      }}
    >
      {detail.data ? (
        <MoneyAmount
          kind="flow"
          size="large"
          cents={detail.data.amountCents}
          neutral={detail.data.type === "transfer"}
        />
      ) : detail.isError ? (
        <p role="alert">That transaction isn’t here any more.</p>
      ) : (
        <Skeleton className="h-10 w-32" />
      )}
    </Drawer>
  );
}
