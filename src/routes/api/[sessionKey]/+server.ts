import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { DatabaseService } from '$lib/database';
import { badRequestError, notFoundError, unauthorizedError } from '$lib/utils';
import type { Participant, SubmitVoteRequest, Vote } from '$lib/types';

export const GET: RequestHandler = async ({ params, request, platform }) => {
	try {
		const token = request.headers.get('x-admin-token');
		const isAdmin = token === platform.env.ADMIN_TOKEN;
		if (token && !isAdmin) {
			unauthorizedError();
		}

		const sessionKey = params.sessionKey;
		if (!sessionKey) {
			badRequestError('Session key is required');
		}

		const db = new DatabaseService(platform.env.DB);

		const session = await db.getSession(sessionKey);
		if (!session) {
			notFoundError();
			return;
		}

		const sessionId = session.id;

		let votes = await db.getVotes(sessionId);
		let participants = await db.getParticipants(sessionId);

		const roundStartTimeDateTime = new Date(
			session.roundStartTime.replace(' ', 'T') + 'Z'
		).getTime();
		
		const getSessionTime = (durationMinutes: number) =>
			new Date(roundStartTimeDateTime + durationMinutes * 60 * 1000).getTime();

		const returnSession = {
			topic: session.topic,
			description: session.description,
			stake: session.stake,
			startTime: roundStartTimeDateTime,
			roundStartTime: session.roundStartTime,
			roundDuration: session.roundDuration
		};

		function removeParticipants(condition: (p: Participant) => Boolean) {
			const toRemove = participants.filter(condition);
			if (toRemove.length === 0) return Promise.resolve([]);
			const removeIds = new Set(toRemove.map((p) => p.id));
			const removeStatements = toRemove.map((p) => db.removeParticipant(p.id));
			// Actually remove from local array
			participants = participants.filter((p) => !removeIds.has(p.id));
			return Promise.all(removeStatements);
		}

		const now = new Date().getTime();

		if (
			now > returnSession.addDescriptionTime &&
			returnSession.addDescriptionTime != returnSession.startTime
		) {
			returnSession.addDescriptionTime = returnSession.startTime;
			db.updateSession({
				...session,
				addDescriptionDuration: 0
			});

			await removeParticipants((p) => !p.description);
		}

		if (
			now > returnSession.voteTime &&
			returnSession.voteTime != returnSession.startTime
		) {
			returnSession.voteTime = returnSession.startTime;
			db.updateSession({
				...session,
				voteDuration: 0
			});

			const nonVoters = new Set(
				participants.filter((p) => !votes.some((v) => v.voterId === p.id))
			);
			await removeParticipants((p) => nonVoters.has(p));

			const voterIds = new Set(participants.map((p) => p.id));

			const votesByVoter = new Map<number, Vote[]>();
			for (const vote of votes) {
				if (!voterIds.has(vote.recipientId)) continue;
				if (!votesByVoter.has(vote.voterId)) votesByVoter.set(vote.voterId, []);
				votesByVoter.get(vote.voterId)!.push(vote);
			}

			for (const votes of votesByVoter.values()) {
				const totalShare = votes.reduce((acc, v) => acc + v.share, 0);
				if (totalShare === 0) continue;

				for (const vote of votes) {
					db.updateVote({
						...vote,
						share: (vote.share / totalShare) * 100,
						reason:
							vote.reason +
							'Adjusted from ' +
							vote.share +
							' shares due to participant removal.'
					});
				}
			}
		}

		if (
			now > returnSession.confirmTime &&
			returnSession.confirmTime != returnSession.startTime
		) {
			returnSession.confirmTime = returnSession.startTime;
			db.updateSession({
				...session,
				confirmDuration: 0
			});

			const confirmStatements = participants
				.filter((p) => !p.confirmed)
				.map((p) => db.updateParticipant({ ...p, confirmed: true }));
			await Promise.all(confirmStatements);
		}

		if (!isAdmin) {
			const allVoted =
				participants.length * (participants.length - 1) === votes.length;

			if (!allVoted) {
				const allHaveDescriptions = participants.every((p) => p.description);

				return json({
					...returnSession,
					participants: participants.map((p) => ({
						id: p.id,
						name: p.name,
						description: p.description
							? allHaveDescriptions
								? p.description
								: 'Submitted'
							: null,
						voted: votes.some((v) => v.voterId === p.id)
					}))
				});
			}
		}

		const participantMap = Object.fromEntries(
			participants.map((p) => [p.id, p])
		);

		const weightedSums = participants.map((p) => {
			const receivedVotes = votes.filter((v) => v.recipientId === p.id);

			const weightedSum = receivedVotes.reduce((sum, v) => {
				const voter = participantMap[v.voterId]!;
				return sum + v.share * voter.roleWeight;
			}, 0);

			const totalVoterWeight = receivedVotes.reduce((sum, v) => {
				const voter = participantMap[v.voterId]!;
				return sum + voter.roleWeight;
			}, 0);

			const avgWeightedVote =
				totalVoterWeight > 0 ? weightedSum / totalVoterWeight : 0;

			const effectiveScore = avgWeightedVote * p.pppWeight;

			return {
				id: p.id,
				name: p.name,
				reasons: receivedVotes.filter((v) => v.reason).map((v) => v.reason),
				effectiveScore
			};
		});

		const totalEffectiveScore = weightedSums.reduce(
			(sum, p) => sum + p.effectiveScore,
			0
		);

		const weightedParticipants = weightedSums.map((p) => ({
			id: p.id,
			name: p.name,
			description: participantMap[p.id].description,
			share:
				totalEffectiveScore > 0
					? Math.floor((p.effectiveScore / totalEffectiveScore) * session.stake)
					: 0,
			reasons: p.reasons
		}));

		return json({
			...returnSession,
			participants: weightedParticipants
		});
	} catch (err) {
		console.error('Error getting session data:', err);
		if (err instanceof Response) {
			throw err;
		}
		badRequestError('Failed to get session data: ' + err.body.message);
	}
};

export const POST: RequestHandler = async ({ params, request, platform }) => {
	try {
		const sessionKey = params.sessionKey;
		if (!sessionKey) {
			badRequestError('Session key is required');
		}

		const db = new DatabaseService(platform.env.DB);

		const vote: SubmitVoteRequest = await request.json();

		const voterId = parseInt(request.headers.get('x-voter-id'));
		if (isNaN(voterId)) {
			badRequestError('Invalid voter ID');
		}

		const session = await db.getSession(sessionKey);
		if (!session) {
			notFoundError();
		}

		const allReasonsExist = vote.participants.every(
			(p) => p.reason && p.reason.trim().length > 0
		);
		if (!allReasonsExist) {
			badRequestError(
				'One or more participants in the vote do not have a share reason'
			);
		}

		const participants = await db.getParticipants(session.id);

		if (vote.participants.length !== participants.length - 1) {
			badRequestError('Invalid number of share participants.');
		}

		const voterExists = participants.some((p) => p.id === voterId);
		if (!voterExists) {
			badRequestError('Voter is not a participant in this session');
		}

		if (vote.participants.some((s) => s.id === voterId)) {
			badRequestError('You cannot vote for yourself');
		}

		const allHaveDescriptions = participants.every((p) => p.description);
		if (!allHaveDescriptions) {
			badRequestError('All participants must have a description before voting');
		}

		const totalShares = vote.participants.reduce((sum, s) => sum + s.share, 0);
		if (totalShares != session.stake) {
			badRequestError('Total shares must equal session stake');
		}

		const hasVotedAlready = await db.voteExists(voterId);
		if (hasVotedAlready) {
			badRequestError('You have already voted in this session');
		}

		const allShareParticipantsExist = vote.participants.every((s) =>
			participants.some((p) => p.id === s.id)
		);
		if (!allShareParticipantsExist) {
			badRequestError('One or more participants in the shares do not exist');
		}

		const sessionId = session.id;

		const success = await db.submitVote(sessionId, vote);
		if (!success) {
			badRequestError('Failed to submit vote');
		}

		const votes = await db.getVotes(sessionId);
		const allVoted =
			votes.length === participants.length * (participants.length - 1);
		if (allVoted) {
			db.updateSession({
				...session,
				voteDuration: 0
			});
		}

		return json({ success: true });
	} catch (err) {
		console.error('Error submitting vote:', err);
		if (err instanceof Response) {
			throw err;
		}
		badRequestError('Failed to submit vote: ' + err.body.message);
	}
};

export const PATCH: RequestHandler = async ({ params, request, platform }) => {
	try {
		const token = request.headers.get('x-admin-token');
		const isAdmin = token === platform.env.ADMIN_TOKEN;
		if (token && !isAdmin) {
			unauthorizedError();
		}

		const sessionKey = params.sessionKey;
		if (!sessionKey) {
			badRequestError('Session key is required');
		}

		const updateParticipant = (await request.json()) as Partial<Participant> & {
			id: number;
		};
		if (!updateParticipant.id) {
			badRequestError('Participant ID required');
		}

		const db = new DatabaseService(platform.env.DB);
		const session = await db.getSession(sessionKey);
		if (!session) {
			notFoundError();
		}

		const participants = await db.getParticipants(session.id);
		const existing = participants.find((p) => p.id === updateParticipant.id);
		if (!existing) {
			badRequestError('Participant does not exist in this session');
		}

		const updatedParticipant: Participant = { ...existing };

		if (updateParticipant.description !== undefined) {
			if (
				!isAdmin &&
				(updateParticipant.description == null || existing.description != null)
			) {
				unauthorizedError();
			}

			updatedParticipant.description = updateParticipant.description;

			const allDescription = participants
				.filter((p) => p.id !== updatedParticipant.id)
				.every((p) => p.description);
			if (allDescription && updatedParticipant.description) {
				db.updateSession({
					...session,
					addDescriptionDuration: 0
				});
			}
		}

		if (updateParticipant.confirmed !== undefined) {
			if (!isAdmin && updateParticipant.confirmed == false) {
				unauthorizedError();
			}

			updatedParticipant.confirmed = updateParticipant.confirmed;

			const allConfirmed = participants
				.filter((p) => p.id !== updatedParticipant.id)
				.every((p) => p.confirmed);
			if (allConfirmed && updatedParticipant.confirmed) {
				db.updateSession({
					...session,
					confirmDuration: 0
				});
			}
		}

		const success = await db.updateParticipant(updatedParticipant);
		if (!success) {
			badRequestError('Failed to update participant');
		}

		return json({ success: true });
	} catch (err) {
		console.error('Error updating participant description:', err);
		if (err instanceof Response) {
			throw err;
		}
		badRequestError(
			'Failed to update participant description: ' + (err as any).body?.message
		);
	}
};

export const DELETE: RequestHandler = async ({ params, request, platform }) => {
	try {
		const adminToken = request.headers.get('x-admin-token');
		if (adminToken != platform.env.ADMIN_TOKEN) {
			unauthorizedError();
		}

		const sessionKey = params.sessionKey;
		if (!sessionKey) {
			badRequestError('Session key is required');
		}

		const db = new DatabaseService(platform.env.DB);

		const success = await db.deleteSession(sessionKey);
		if (!success) {
			badRequestError('Failed to delete session');
		}

		return json({ success: true });
	} catch (err) {
		console.error('Error deleting session:', err);
		if (err instanceof Response) {
			throw err;
		}
		badRequestError('Failed to delete session: ' + err.body.message);
	}
};
