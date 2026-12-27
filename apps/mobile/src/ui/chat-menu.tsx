import {
  createRoomGroup,
  deleteRoom,
  deleteRoomGroup,
  inviteAgents,
  moveRoom,
  newId,
  renameRoom,
  renameRoomGroup,
  setRoomMuted,
  setRoomPinned,
} from '@maxelle/core';
import type { Room, RoomGroup } from '@maxelle/core';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { usePhone, useServices, useWorkspace } from '../services/context';
import { Button, Field, Notice, Round } from './controls';
import { MenuRow } from './menu-row';
import { Face } from './portrait';
import type { Origin } from './origin';
import { Sheet, useSheet } from './sheet';
import { T } from './text';
import { useRun } from './use-run';

export type ChatPage = 'menu' | 'rename' | 'agents' | 'group' | 'delete';

/** What can be done with a conversation, in its header and on its row in Chats. */
export function chatActions(room: Room) {
  return [
    { name: 'rename', label: 'Rename' },
    { name: 'pin', label: room.pinned ? 'Unpin' : 'Pin' },
    { name: 'mute', label: room.muted ? 'Unmute' : 'Mute' },
    { name: 'agents', label: 'Add an agent' },
    { name: 'group', label: 'Move to group' },
    { name: 'delete', label: 'Delete' },
  ] as const;
}

export function useChatToggle() {
  const { store } = useServices();
  return (room: Room, name: 'pin' | 'mute') =>
    store.update((workspace) =>
      name === 'pin'
        ? setRoomPinned(workspace, room.id, !room.pinned)
        : setRoomMuted(workspace, room.id, !room.muted),
    );
}

export function ChatMenu({
  room,
  start = 'menu',
  onClose,
  onDeleted,
  origin,
}: {
  room: Room;
  origin?: Origin | undefined;
  start?: ChatPage;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { store, replier } = useServices();
  const { agents, roomGroups = [] } = useWorkspace();
  const { foldedGroups } = usePhone();
  const services = useServices();
  const [naming, setNaming] = useState(false);
  const [groupName, setGroupName] = useState('');
  const toggle = useChatToggle();
  const { error, run } = useRun();
  const [page, setPage] = useState(start);
  const [title, setTitle] = useState(room.title);
  const others = agents.filter((agent) => !room.agentIds.includes(agent.id));
  const { ref: sheet, close } = useSheet(onClose);
  const act = (action: () => Promise<unknown>) =>
    void run(async () => {
      await action();
      close();
    });
  const save = () => {
    if (title.trim()) act(() => store.update((next) => renameRoom(next, room.id, title)));
  };
  const move = (groupId: string, name = '') =>
    act(async () => {
      await store.update((next) => {
        const made = name ? createRoomGroup(next, { id: groupId, name }) : next;
        return moveRoom(made, room.id, groupId);
      });
      // The chat would vanish into a closed group.
      if (foldedGroups.includes(groupId)) await services.toggleGroup(groupId);
    });
  const create = () => {
    if (groupName.trim()) move(newId(), groupName);
  };
  const titles = {
    menu: room.title,
    rename: 'Rename',
    agents: 'Add an agent',
    group: 'Move to group',
    delete: 'Delete this conversation?',
  };

  return (
    <Sheet ref={sheet} origin={origin} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {page === 'menu' || start !== 'menu' ? null : (
          <Round icon="left" label="Back to the menu" plain onPress={() => setPage('menu')} />
        )}
        <T kind="heading" accessibilityRole="header" numberOfLines={2} style={{ flex: 1 }}>
          {titles[page]}
        </T>
      </View>
      {page === 'menu' ? (
        chatActions(room).map(({ name, label }) => (
          <MenuRow
            key={name}
            icon={
              (
                {
                  rename: 'edit',
                  pin: 'download',
                  mute: 'bell',
                  agents: 'user',
                  group: 'folder',
                  delete: 'close',
                } as const
              )[name]
            }
            title={label}
            next={name === 'rename' || name === 'agents' || name === 'group'}
            onPress={() =>
              name === 'pin' || name === 'mute' ? act(() => toggle(room, name)) : setPage(name)
            }
          />
        ))
      ) : page === 'rename' ? (
        <>
          <Field
            label="Name"
            value={title}
            onChangeText={setTitle}
            onSubmitEditing={save}
            autoFocus
            selectTextOnFocus
            maxLength={180}
            returnKeyType="done"
          />
          <Button label="Save" disabled={!title.trim()} onPress={save} />
        </>
      ) : page === 'agents' ? (
        others.length ? (
          others.map((agent) => (
            <Pressable
              key={agent.id}
              accessibilityRole="button"
              accessibilityLabel={`${agent.name}, ${agent.role}`}
              onPress={() =>
                act(() => store.update((next) => inviteAgents(next, room.id, [agent.id])))
              }
              style={({ pressed }) => [
                { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
                pressed && { opacity: 0.6 },
              ]}
            >
              <Face agent={agent} size={34} />
              <View style={{ flex: 1 }}>
                <T kind="item">{agent.name}</T>
                <T kind="small">{agent.role}</T>
              </View>
            </Pressable>
          ))
        ) : (
          <T kind="note">Everyone is already here.</T>
        )
      ) : page === 'group' ? (
        <>
          {[...roomGroups, { id: '', name: 'No group' }].map((group) => {
            const chosen = (room.groupId ?? '') === group.id;
            return (
              <MenuRow
                key={group.id}
                icon={chosen ? 'check' : undefined}
                title={group.name}
                selected={chosen}
                onPress={() => move(group.id)}
              />
            );
          })}
          {naming ? (
            <>
              <Field
                label="Group name"
                value={groupName}
                onChangeText={setGroupName}
                onSubmitEditing={create}
                autoFocus
                maxLength={80}
                returnKeyType="done"
              />
              <Button label="Create and move" disabled={!groupName.trim()} onPress={create} />
            </>
          ) : (
            <MenuRow icon="plus" title="New group" onPress={() => setNaming(true)} />
          )}
        </>
      ) : (
        <>
          <T kind="note">
            It is removed from all your synced devices. Tasks made from it stay on your plan.
          </T>
          <Button
            label="Delete conversation"
            onPress={() =>
              act(async () => {
                replier.stop(room.id);
                onDeleted?.();
                await store.update((next) => deleteRoom(next, room.id));
              })
            }
          />
          <Button label="Keep it" kind="ghost" onPress={close} />
        </>
      )}
      <Notice text={error} />
    </Sheet>
  );
}

export type GroupPage = 'menu' | 'rename' | 'delete';

export const groupActions = [
  { name: 'rename', label: 'Rename group' },
  { name: 'delete', label: 'Delete group' },
] as const;

export function GroupMenu({
  group,
  start = 'menu',
  onClose,
  origin,
}: {
  group: RoomGroup;
  start?: GroupPage;
  onClose: () => void;
  origin?: Origin | undefined;
}) {
  const { store } = useServices();
  const { error, run } = useRun();
  const [page, setPage] = useState(start);
  const [name, setName] = useState(group.name);
  const { ref: sheet, close } = useSheet(onClose);
  const act = (action: () => Promise<unknown>) =>
    void run(async () => {
      await action();
      close();
    });
  const save = () => {
    if (name.trim()) act(() => store.update((next) => renameRoomGroup(next, group.id, name)));
  };
  const titles = { menu: group.name, rename: 'Rename group', delete: 'Delete this group?' };

  return (
    <Sheet ref={sheet} origin={origin} onClose={onClose}>
      <T kind="heading" accessibilityRole="header" numberOfLines={1}>
        {titles[page]}
      </T>
      {page === 'menu' ? (
        groupActions.map((action) => (
          <MenuRow
            key={action.name}
            icon={action.name === 'rename' ? 'edit' : 'close'}
            title={action.label}
            next={action.name === 'rename'}
            onPress={() => setPage(action.name)}
          />
        ))
      ) : page === 'rename' ? (
        <>
          <Field
            label="Group name"
            value={name}
            onChangeText={setName}
            onSubmitEditing={save}
            autoFocus
            selectTextOnFocus
            maxLength={80}
            returnKeyType="done"
          />
          <Button label="Save" disabled={!name.trim()} onPress={save} />
        </>
      ) : (
        <>
          <T kind="note">Its chats are kept.</T>
          <Button
            label="Delete group"
            onPress={() => act(() => store.update((next) => deleteRoomGroup(next, group.id)))}
          />
          <Button label="Keep it" kind="ghost" onPress={close} />
        </>
      )}
      <Notice text={error} />
    </Sheet>
  );
}
