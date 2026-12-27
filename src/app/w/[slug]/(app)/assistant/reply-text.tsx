import { Fragment } from "react";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { readReply, type Inline } from "@/lib/assistant/reply-format";
import { cn } from "@/lib/utils";

/** Words with their marks, as text nodes only (and links inside the app). */
function Words({ parts }: { parts: Inline[] }) {
  return parts.map((part, i) => {
    let node: React.ReactNode = part.text;
    if (part.code)
      node = <code className="bg-muted rounded px-1 py-0.5 font-mono text-[0.92em]">{node}</code>;
    if (part.italic) node = <em>{node}</em>;
    if (part.bold) node = <strong className="font-semibold">{node}</strong>;
    if (part.href)
      node = (
        <a href={part.href} className="text-link font-medium hover:underline">
          {node}
        </a>
      );
    return <Fragment key={i}>{node}</Fragment>;
  });
}

/** One of the assistant's replies, with headings, lists and tables drawn as such. */
export function ReplyText({ text }: { text: string }) {
  const blocks = readReply(text);
  return (
    <div className="text-read flex flex-col gap-3 leading-relaxed">
      {blocks.map((block, i) => {
        switch (block.kind) {
          case "heading":
            return (
              <h3 key={i} className={cn("font-display text-title-sm", i > 0 && "mt-3")}>
                <Words parts={block.text} />
              </h3>
            );
          case "paragraph":
            return (
              <p key={i}>
                {block.lines.map((line, j) => (
                  <Fragment key={j}>
                    {j > 0 && <br />}
                    <Words parts={line} />
                  </Fragment>
                ))}
              </p>
            );
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List
                key={i}
                start={block.ordered && block.start !== 1 ? block.start : undefined}
                className={cn(
                  "flex flex-col gap-1.5 pl-6",
                  block.ordered ? "list-decimal" : "list-disc",
                  "marker:text-muted-foreground",
                )}
              >
                {block.items.map((item, j) => (
                  <li key={j} className="pl-1">
                    <Words parts={item} />
                  </li>
                ))}
              </List>
            );
          }
          case "table":
            return (
              <TableScroll key={i} className="bg-card rounded-lg border">
                <Table>
                  <thead>
                    <tr>
                      {block.head.map((cell, c) => (
                        <Th key={c} numeric={block.numeric[c]}>
                          <Words parts={cell} />
                        </Th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r} className={row.sub ? "text-muted-foreground" : undefined}>
                        {row.cells.map((cell, c) => (
                          <Td
                            key={c}
                            numeric={block.numeric[c]}
                            className={cn(
                              c === 0 && row.sub && "pl-8",
                              c === 0 && !row.sub && "font-medium",
                            )}
                          >
                            <Words parts={cell} />
                          </Td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </TableScroll>
            );
        }
      })}
    </div>
  );
}
