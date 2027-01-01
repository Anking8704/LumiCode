import { useGT } from "gt-react-native";
import { useMemo, useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { replyOutline, markdownReferenceDefinitions } from "../../lib/markdownDocument";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import type { SelectableMarkdownTextProps } from "../../native/SelectableMarkdownText.types";

type Page = {kind:"contents"} | {kind:"section";offset:number} | {kind:"table";index:number};
const conclusion = /conclusion|summary|takeaways|结论|总结|結論|まとめ|요약|résumé|resumen|fazit|conclusão|итог|podsumowanie|sammanfattning/i;

export function ReplyReader(props:SelectableMarkdownTextProps) {
  const gt = useGT();
  const {markdown} = props;
  const {headings,tables} = useMemo(()=>replyOutline(markdown),[markdown]);
  const [page,setPage] = useState<Page|null>(null);
  const [cards,setCards] = useState(false);
  const [expanded,setExpanded] = useState<number|null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const close = ()=>setPage(null);
  const long = markdown.length >= 2400;
  if (!long && !tables.length) return null;
  const last = headings.findLast(h=>conclusion.test(h.title)) ?? headings.at(-1);
  const table = page?.kind==="table" ? tables[page.index] : undefined;
  const headers = table?.[0] ?? [];
  const end = page?.kind==="section" && page.offset===-1;
  const jump = ()=>setPage({kind:"section",offset:last?.offset??-1});
  const openTable = (index:number)=>{
    setCards(false);
    setExpanded(null);
    setPage({kind:"table",index});
  };
  return <>
    <View className="flex-row flex-wrap items-center gap-2 py-1">
      {long && headings.length ? <Button icon="text.alignleft" label={gt`Contents`} onPress={()=>setPage({kind:"contents"})}/> : null}
      {long ? <Button tone="text" label={gt`Jump to conclusion`} onPress={jump}/> : null}
      {tables.map((_,index)=><Button key={"table-"+index} label={gt`Table ${{number:index+1}}`} onPress={()=>openTable(index)}/>)}
    </View>
    {page ? <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView className="flex-1 bg-screen">
        <View className="flex-row flex-wrap items-center justify-between gap-2 px-4 py-2">
          <Button label={gt`Back to reply`} onPress={close}/>
          {table ? <Button label={cards?gt`Table view`:gt`Row details`} onPress={()=>setCards(!cards)}/> :
            page.kind!=="contents" && headings.length ? <Button tone="text" label={gt`Contents`} onPress={()=>setPage({kind:"contents"})}/> : null}
        </View>
        <ScrollView key={JSON.stringify(page)} ref={scroll} contentContainerClassName="gap-3 px-5 pb-10"
          onContentSizeChange={end?()=>scroll.current?.scrollToEnd({animated:false}):undefined}>
          {page.kind==="contents" ? headings.map(h=>
            <Pressable key={h.offset} accessibilityRole="button" className="min-h-12 justify-center border-b border-border py-3 active:opacity-60"
              style={{paddingLeft:Math.min(h.depth-1,3)*12}} onPress={()=>setPage({kind:"section",offset:h.offset})}>
              <Text className="text-base">{h.title}</Text>
            </Pressable>) : page.kind==="section" ?
            <SelectableMarkdownText {...props} markdown={page.offset>0 ? markdown.slice(page.offset)+"\n\n"+markdownReferenceDefinitions(markdown).join("\n") : markdown}/> :
            table && cards ? table.slice(1).map((row,i)=>
              <View key={"r-"+i} className="gap-2 rounded-2xl border border-border bg-card-alt px-4">
                <Pressable accessibilityRole="button" accessibilityState={{expanded:expanded===i}} className="min-h-12 justify-center" onPress={()=>setExpanded(expanded===i?null:i)}>
                  <Text className="font-t3-medium text-primary-text">{i+1} · {row[0]}</Text>
                </Pressable>
                {expanded===i ? headers.map((name,j)=><View key={"c-"+j} className="gap-1 pb-3">
                  <Text className="text-xs text-foreground-muted">{name}</Text>
                  <Text selectable className="text-base">{row[j]??""}</Text>
                </View>):null}
              </View>) :
              <ScrollView horizontal><View>{table?.map((row,i)=><View key={"r-"+i} className="flex-row border-b border-border">
                {headers.map((_,j)=><Text selectable key={"c-"+j} className={i===0?"w-44 bg-card-alt p-3 font-t3-medium":"w-44 p-3"}>{row[j]??""}</Text>)}
              </View>)}</View></ScrollView>}
        </ScrollView>
      </SafeAreaView>
    </Modal>:null}
  </>;
}
