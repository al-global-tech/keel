import { createHash } from "node:crypto";
import type { Room } from "./store.js";

export const DIRECT_ROOM_ID_PREFIX = "direct-";

const DIRECT_ROOM_HASH_LENGTH = 24;

export interface DirectRoomViolation {
	code: string;
	message: string;
}

export class DirectRoomInvariantError extends Error {
	readonly status = 409;
	readonly code: string;

	constructor(violation: DirectRoomViolation) {
		super(violation.message);
		this.name = "DirectRoomInvariantError";
		this.code = violation.code;
	}
}

export function directRoomId(accountId: string, botId: string): string {
	const hash = createHash("sha256").update(`${accountId}\u0000${botId}`).digest("hex");
	return `${DIRECT_ROOM_ID_PREFIX}${hash.slice(0, DIRECT_ROOM_HASH_LENGTH)}`;
}

export function isDirectRoom(room: Pick<Room, "kind"> | null | undefined): boolean {
	return room?.kind === "direct";
}

export function isGroupRoom(room: Pick<Room, "kind"> | null | undefined): boolean {
	return !isDirectRoom(room);
}

export function assertDirectRoom(room: Room): Room {
	const violation = directRoomViolation(room);
	if (violation) throw new DirectRoomInvariantError(violation);
	return room;
}

export function directRoomViolation(room: Room): DirectRoomViolation | undefined {
	if (!isDirectRoom(room)) return { code: "ROOM_NOT_DIRECT", message: "Room is not a direct chat" };
	if (room.id !== directRoomId(room.accountId, room.botIds[0] ?? ""))
		return { code: "DIRECT_ROOM_ID", message: "Direct room id must be derived from account and Bot" };
	if (room.botIds.length !== 1)
		return { code: "DIRECT_ROOM_MEMBERS", message: "Direct room must have exactly one Bot" };
	if (room.primaryBotId !== room.botIds[0])
		return { code: "DIRECT_ROOM_PRIMARY", message: "Direct room primary Bot must be its only member" };
	if (room.router) return { code: "DIRECT_ROOM_ROUTER", message: "Direct room cannot enable a group router" };
	if (room.blackboard) return { code: "DIRECT_ROOM_BLACKBOARD", message: "Direct room cannot carry a blackboard" };
	if (room.webhooks?.length) return { code: "DIRECT_ROOM_WEBHOOKS", message: "Direct room cannot register webhooks" };
	if (room.canvasBinding) return { code: "DIRECT_ROOM_CANVAS", message: "Direct room cannot bind a canvas" };
	if (room.hubRelayBaseUrl) return { code: "DIRECT_ROOM_RELAY", message: "Direct room cannot relay to another Hub" };
	return undefined;
}

export function groupRoomsOf(rooms: readonly Room[], accountId: string): Room[] {
	return rooms.filter((room) => room.accountId === accountId && isGroupRoom(room));
}

export function pruneLegacyDirectRooms(rooms: readonly Room[]): { rooms: Room[]; removedRoomIds: string[] } {
	const removedRoomIds: string[] = [];
	const kept: Room[] = [];
	for (const room of rooms) {
		if (isDirectRoom(room)) removedRoomIds.push(room.id);
		else kept.push(room);
	}
	return { rooms: kept, removedRoomIds };
}
