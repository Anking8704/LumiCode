import { msg, useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import {useAtomValue} from "@effect/atom-react";
import {AsyncResult} from "effect/reactivity";
import {mobilePreferencesAtom,saveMobilePreferences} from "../state/preferences";
import {useAtomCommand} from "../state/use-atom-command";
import {Button} from "../components/ui/Button";
import {SafeAreaView} from "react-native-safe-area-context";
import { Modal,View,FlatList,Pressable, ScrollView, Text } from "react-native";
import type { MarkdownStyle } from "react-native-enriched-markdown";

import { Menu } from "../components/ui/Menu";
import { CopyTextButton } from "../features/threads/CopyTextButton";
import { useMarkdownCodeHighlight } from "../features/threads/markdownCodeHighlightState";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { type HighlightScheme, withTokenStarts } from "../lib/highlights";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { CodeBlockFrame, CodeBlockHeaderButton } from "./CodeBlockFrame";
import { fencedCodeMarkdown } from "./codeBlockMarkdown";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

// Header names from enriched-markdown's CodeBlockLanguages.cpp that are not the fence capitalized.
const FENCE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  cc: "C++",
  cpp: "C++",
  cxx: "C++",
  cs: "C#",
  csharp: "C#",
  graphql: "GraphQL",
  objc: "Objective-C",
  objectivec: "Objective-C",
  php: "PHP",
  rb: "Ruby",
  scss: "SCSS",
  sql: "SQL",
  toml: "TOML",
  xml: "XML",
};

// The native block's long-press menu, with its labels and iOS symbols.
const CODE_MENU_ACTIONS = [
  {
    id: "copy-code",
    title: msg({ context: "verb, copies the code" })`Copy`,
    image: "doc.on.doc",
  },
  { id: "copy-markdown", title: msg("Copy as Markdown"), image: "doc.text" },
];

/** A fence in a language enriched-markdown cannot colour, drawn like its native block. */
export function HighlightedCodeBlock(props: {
  readonly code: string;
  readonly fence: string;
  readonly language: string;
  /** False only while the library withholds an unclosed fence (`streamingAnimation`, which T3 never enables, so always true today); highlighting waits for it. */
  readonly complete: boolean;
  readonly scheme: HighlightScheme;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly codeStyle: NonNullable<MarkdownStyle["codeBlock"]>;
}) {
  const { code, codeStyle, textStyle } = props;
  const gt = useGT();
  const resolve = useMessages();
  const preferences=useAtomValue(mobilePreferencesAtom);
  const save=useAtomCommand(saveMobilePreferences);
  const wrapped=AsyncResult.isSuccess(preferences)&&preferences.value.wrapCode===true;
  const [full,setFull]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [selection,select]=useState<readonly [number,number]|null>(null);
  const all=code.split("\n");
  const collapsed=!expanded && all.length>32;
  const preview=collapsed?all.slice(0,12).join("\n"):code;
  const selected=selection?all.slice(selection[0],selection[1]+1).join("\n"):code;
  const lines = useMarkdownCodeHighlight({
    code:preview,
    language: props.language,
    theme: props.scheme,
    enabled: props.complete,
  });
  const fence = props.fence.toLowerCase();
  const text = (
    // Not selectable: as in the native block, a long-press opens the copy menu instead.
    <Text
      style={{
        color: codeStyle.color,
        fontFamily: codeStyle.fontFamily,
        fontSize: codeStyle.fontSize,
        lineHeight: codeStyle.lineHeight,
      }}
    >
      {(lines ? withTokenStarts(lines) : undefined)?.flatMap((line, lineIndex) => {
        const separator = lineIndex > 0 ? "\n" : "";
        return [
          separator,
          ...line.map(({ token, start }) => {
            return (
              <Text key={start} style={token.color ? { color: token.color } : undefined}>
                {token.content}
              </Text>
            );
          }),
        ];
      }) ?? preview}
    </Text>
  );
  // Inside the scroller: on iOS an ancestor JS responder disables a ScrollView's panning.
  const content = (
    <Menu
      shouldOpenOnLongPress
      actions={CODE_MENU_ACTIONS.map((action) => ({ ...action, title: resolve(action.title) }))}
      style={{ flexGrow: 1 }}
      onPressAction={({ nativeEvent }) => {
        copyTextWithHaptic(
          nativeEvent.event === "copy-markdown" ? fencedCodeMarkdown(code, props.fence) : code,
        );
      }}
    >
      <Pressable style={{ padding: codeStyle.padding }}>{text}</Pressable>
    </Menu>
  );
  return (
    <CodeBlockFrame
      label={FENCE_DISPLAY_NAMES[fence] ?? fence.charAt(0).toUpperCase() + fence.slice(1)}
      textStyle={textStyle}
      actions={
        <>
          <CodeBlockHeaderButton icon="arrow.up.left.and.arrow.down.right" label={gt`Full screen`} textStyle={textStyle} onPress={()=>{select(null);setFull(true);}}/>
          <CodeBlockHeaderButton
            icon="text.alignleft"
            label={wrapped ? gt`Disable line wrap` : gt`Wrap lines`}
            textStyle={textStyle}
            active={wrapped}
            onPress={() => void save({wrapCode:!wrapped})}
          />
          <CopyTextButton
            accessibilityLabel={gt`Copy code`}
            text={code}
            buttonSize={18}
            iconSize={14}
            tintColor={themeColorWithAlpha(textStyle.codeColor, 0.6)}
            copiedTintColor={textStyle.codeColor}
          />
        </>
      }
    >
      {wrapped ? (
        content
      ) : (
        <ScrollView
          horizontal
          // As in the thread feed: with the keyboard open, the first long-press reaches the copy menu.
          keyboardShouldPersistTaps="always"
          contentContainerStyle={{ flexGrow: 1 }}
        >
          {content}
        </ScrollView>
      )}
      {all.length>32?<Button tone="text" label={collapsed?gt`Show all ${{count:all.length}} lines`:gt`Collapse`} onPress={()=>setExpanded(!expanded)}/>:null}
      {full?<Modal visible animationType="slide" onRequestClose={()=>setFull(false)}>
        <SafeAreaView className="flex-1 bg-screen">
          <View className="flex-row flex-wrap items-center gap-2 px-3 py-2">
            <Button label={gt`Close`} onPress={()=>setFull(false)}/>
            <Button tone="text" label={wrapped?gt`Disable line wrap`:gt`Wrap lines`} onPress={()=>void save({wrapCode:!wrapped})}/>
            <Button tone="primary" label={selection?gt`Copy lines ${{first:selection[0]+1}}–${{last:selection[1]+1}}`:gt`Copy code`} onPress={()=>copyTextWithHaptic(selected)}/>
          </View>
          <Text className="px-4 pb-3 text-sm text-foreground-muted">{gt`Tap the first and last line to copy a range.`}</Text>
          <CodeViewport wrapped={wrapped}>
            <FlatList data={all} extraData={selection} style={{flex:1}} keyboardShouldPersistTaps="handled" keyExtractor={(_,i)=>String(i)}
              renderItem={({item,index})=>{
                const active=!!selection && index>=selection[0]&&index<=selection[1];
                return <Pressable accessibilityRole="button" accessibilityState={{selected:active}} className={active?"min-h-9 flex-row items-start bg-primary/20 px-3 py-2":"min-h-9 flex-row items-start px-3 py-2 active:bg-card-alt"}
                  onPress={()=>select(previous=>!previous||previous[0]!==previous[1]?[index,index]:previous[0]===index?null:[Math.min(previous[0],index),Math.max(previous[0],index)])}>
                  <Text className="mr-3 font-mono text-xs text-foreground-muted" style={{minWidth:String(all.length).length*10}}>{index+1}</Text>
                  <Text className="font-mono text-sm text-foreground" style={wrapped?{flex:1}:undefined}>{item||" "}</Text>
                </Pressable>;
              }}/>
          </CodeViewport>
        </SafeAreaView>
      </Modal>:null}
    </CodeBlockFrame>
  );
}

function CodeViewport({ wrapped, children }: { wrapped:boolean; children:ReactNode }) {
  if (wrapped) return <View className="flex-1">{children}</View>;
  return (
    <ScrollView horizontal contentContainerStyle={{flexGrow:1}}>
      {children}
    </ScrollView>
  );
}
