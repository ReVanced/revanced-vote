import type { D1Database } from '@cloudflare/workers-types';
import type {
	Session,
	Participant,
	SubmitVoteRequest,
	CreateSessionRequest,
	Vote
} from './types.js';

export class DatabaseService {
	private db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	async createSession(
		session: CreateSessionRequest & { sessionKey: string }
	): Promise<void> {
		const result = await this.db
			.prepare(
				'INSERT INTO sessions (key, topic, description, stake, round_duration) VALUES (?, ?, ?, ?, ?) RETURNING id'
			)
			.bind(
				session.sessionKey,
				session.topic,
				session.description,
				session.stake,
				session.roundDuration
			)
			.first<{ id: number }>();

		if (!result) {
			throw new Error('Failed to create session');
		}

		const participantStatements = session.participants.map((participant) =>
			this.db
				.prepare(
					'INSERT INTO participants (session_id, name, role_weight, ppp_weight) VALUES (?, ?, ?, ?)'
				)
				.bind(
					result.id,
					participant.name,
					participant.roleWeight,
					participant.pppWeight
				)
		);

		await this.db.batch(participantStatements);
	}

	async getSessionKeys(): Promise<string[]> {
		const { results } = await this.db
			.prepare('SELECT key FROM sessions')
			.all<{ key: string }>();

		return results.map((row) => row.key);
	}

	async getSession(sessionKey: string): Promise<Session | null> {
		const result = await this.db
			.prepare(
				`
				SELECT id, key, topic, description, stake, round_start_time AS roundStartTime, add_description_duration AS addDescriptionDuration, vote_duration AS voteDuration,confirm_duration AS confirmDuration
				FROM sessions
				WHERE key = ?
				LIMIT 1
				`
			)
			.bind(sessionKey)
			.first<Session>();
		return result || null;
	}

	async getParticipants(sessionId: number): Promise<Participant[]> {
		const { results } = await this.db
			.prepare(
				'SELECT id, name, description, role_weight as roleWeight, ppp_weight as pppWeight, confirmed FROM participants WHERE session_id = ?'
			)
			.bind(sessionId)
			.all<Participant>();
		return results || [];
	}

	async submitVote(
		sessionId: number,
		vote: SubmitVoteRequest
	): Promise<boolean> {
		try {
			const voteStatements = vote.participants.map((p) =>
				this.db
					.prepare(
						'INSERT INTO votes (session_id, voter_id, recipient_id, share, reason) VALUES (?, ?, ?, ?, ?)'
					)
					.bind(sessionId, vote.voterId, p.id, p.share, p.reason)
			);

			await this.db.batch(voteStatements);
			return true;
		} catch (error) {
			console.error('Error submitting vote:', error);
			return false;
		}
	}

	async voteExists(voterId: number): Promise<boolean> {
		const result = await this.db
			.prepare('SELECT id FROM votes WHERE voter_id = ? LIMIT 1')
			.bind(voterId)
			.first();

		return !!result;
	}

	async updateVote(vote: Vote): Promise<boolean> {
		try {
			const { success } = await this.db
				.prepare(
					`
					UPDATE votes
					SET share = ?, reason = ?
					WHERE voter_id = ? AND recipient_id = ?
					`
				)
				.bind(vote.share, vote.reason, vote.voterId, vote.recipientId)
				.run();
			return success;
		} catch (error) {
			console.error('Error updating vote:', error);
			return false;
		}
	}

	async updateSession(session: Session): Promise<boolean> {
		try {
			const { success } = await this.db
				.prepare(
					`
					UPDATE sessions
					SET round_start_time = ?
					WHERE id = ?
					`
				)
				.bind(session.roundStartTime, session.id)
				.run();
			return success;
		} catch (error) {
			console.error('Error updating session:', error);
			return false;
		}
	}

	async removeParticipant(participantId: number): Promise<boolean> {
		try {
			const { success } = await this.db
				.prepare('DELETE FROM participants WHERE id = ?')
				.bind(participantId)
				.run();
			return success;
		} catch (error) {
			console.error('Error deleting participant:', error);
			return false;
		}
	}

	async updateParticipant(participant: Participant): Promise<boolean> {
		try {
			const { success } = await this.db
				.prepare(
					`
					UPDATE participants 
					SET description = ?, confirmed = ?
					WHERE id = ?
					`
				)
				.bind(participant.description, participant.confirmed, participant.id)
				.run();
			return success;
		} catch (error) {
			console.error('Error updating participant description:', error);
			return false;
		}
	}

	async deleteSession(sessionKey: string): Promise<boolean> {
		try {
			const { success } = await this.db
				.prepare('DELETE FROM sessions WHERE key = ?')
				.bind(sessionKey)
				.run();
			return success;
		} catch (error) {
			console.error('Error deleting session:', error);
			return false;
		}
	}

	async getVotes(sessionId: number): Promise<Array<Vote>> {
		const { results } = await this.db
			.prepare(
				`
				SELECT voter_id as voterId, recipient_id as recipientId, share, reason
				FROM votes
				WHERE session_id = ?
				`
			)
			.bind(sessionId)
			.all<{
				voterId: number;
				recipientId: number;
				share: number;
				reason: string;
			}>();

		return results;
	}
}
