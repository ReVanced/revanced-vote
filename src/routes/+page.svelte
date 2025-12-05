<script lang="ts">
	import { onMount } from 'svelte';

	let adminToken = '';

	let newSession = {
		topic: '',
		description: '',
		stake: null,
		roundDuration: 1440,
		participants: [
			{ name: '', roleWeight: 1, pppWeight: 1 },
			{ name: '', roleWeight: 1, pppWeight: 1 }
		]
	};

	let sessionKey = '';
	let sessionKeys: string[] | null = null;

	let currentSession: {
		id: number;
		topic: string;
		description: string;
		roundStartTime: number;
		roundDuration: number;
		stake: number;
		participants: {
			id: number;
			name: string;
			description?: string;
			share?: number;
			percentage?: number;
			reason?: string;
			reasons?: string[];
			voted?: boolean;
		}[];
	} | null = null;

	$: allDescriptionsSubmitted =
		currentSession?.participants.every(
			(p) => p.description && p.description.trim() !== ''
		) || false;

	let currentParticipant: {
		id: number;
		description?: string;
		reasons?: string[];
		confirmed?: boolean;
	} | null = null;

	$: totalAllocatedShares =
		currentSession?.participants.reduce((sum, p) => sum + (p.share || 0), 0) ||
		0;

	let message = '';
	let messageType: 'success' | 'error' = 'success';

	let now = Date.now();

	function getTime(time: number, currentNow: number) {
		const target = new Date(time).getTime();
		const totalSeconds = Math.max(0, Math.floor((target - currentNow) / 1000));
		const h = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
		const m = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
		const s = String(totalSeconds % 60).padStart(2, '0');
		return `${h}h ${m}m ${s}s`;
	}

	onMount(() => {
		const queryParams = new URLSearchParams(window.location.search);
		if ((sessionKey = queryParams.get('sessionKey'))) viewSession();

		const timer = setInterval(() => {
			now = Date.now();
		}, 1000);

		return () => clearInterval(timer);
	});

	function distributeEqually() {
		const numParticipants = currentSession.participants.length;
		const equalShare = parseFloat(
			(currentSession.stake / numParticipants).toFixed(2)
		);

		currentSession.participants
			.slice(0, numParticipants)
			.forEach((participant) => {
				participant.share = equalShare;
				participant.percentage = parseFloat(
					((equalShare / currentSession.stake) * 100).toFixed(2)
				);
			});

		currentSession = { ...currentSession };
	}

	function addParticipant() {
		newSession.participants = [
			...newSession.participants,
			{ name: '', roleWeight: 1, pppWeight: 1 }
		];
	}

	function removeParticipant() {
		newSession.participants = newSession.participants.slice(0, -1);
	}

	function selectParticipant(participant) {
		currentParticipant = {
			...participant
		};

		if (participant.description && !participant.reasons) {
			currentSession.participants = currentSession.participants.filter(
				(p) => p.id !== currentParticipant.id
			);
		}
	}

	function updateCurrentParticipant() {
		const headers = {
			'Content-Type': 'application/json'
		};
		if (adminToken) {
			headers['x-admin-token'] = adminToken;
		}

		fetch(`/api/${sessionKey}`, {
			method: 'PATCH',
			headers,
			body: JSON.stringify(currentParticipant)
		})
			.then(async (response) => {
				if (response.ok) {
					showMessage('Updated participant successfully!', 'success');
					currentParticipant = null;
					await viewSession();
				} else {
					const error = (await response.json()) as { message: string };
					showMessage(error.message, 'error');
				}
			})
			.catch((err) => {
				showMessage(err, 'error');
			});
	}

	async function createSession() {
		try {
			const response = await fetch('/api', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-admin-token': adminToken
				},
				body: JSON.stringify(newSession)
			});

			if (response.ok) {
				sessionKey = (await response.json()) as string;
				showMessage(
					`Session created successfully! Session key: ${sessionKey}`,
					'success'
				);
				currentSession = null;
				getSessionKeys();
			} else {
				const error = (await response.json()) as { message: string };
				showMessage(error.message, 'error');
			}
		} catch (err) {
			showMessage(err, 'error');
		}
	}

	async function submitVote() {
		try {
			const response = await fetch(`/api/${sessionKey}`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-voter-id': currentParticipant.id.toString()
				},
				body: JSON.stringify({
					voterId: currentParticipant.id,
					participants: currentSession.participants.map(
						({ id, share, reason }) => ({
							id,
							share: share || 0,
							reason
						})
					)
				})
			});

			if (response.ok) {
				showMessage('Vote submitted successfully!', 'success');
				currentParticipant = null;
				await viewSession();
			} else {
				const error = (await response.json()) as { message: string };
				showMessage(error.message, 'error');
			}
		} catch (err) {
			showMessage(err, 'error');
		}
	}

	async function viewSession() {
		try {
			const headers: any = {
				'Content-Type': 'application/json'
			};

			if (adminToken) {
				headers['x-admin-token'] = adminToken;
			}

			const response = await fetch(`/api/${sessionKey}`, {
				method: 'GET',
				headers
			});

			if (response.ok) {
				currentSession = await response.json();
			} else {
				const error = (await response.json()) as { message: string };
				showMessage(error.message, 'error');
			}
		} catch (err) {
			showMessage(err, 'error');
		}
	}

	let getSessionKeysTimeout: number;
	function getSessionKeys() {
		sessionKeys = null;

		if (!adminToken) {
			message = null;
			return;
		}

		if (getSessionKeysTimeout) {
			clearTimeout(getSessionKeysTimeout);
		}

		getSessionKeysTimeout = setTimeout(async () => {
			try {
				const response = await fetch('/api', {
					method: 'GET',
					headers: {
						'Content-Type': 'application/json',
						'x-admin-token': adminToken
					}
				});

				if (response.ok) {
					sessionKeys = (await response.json()) as string[];
				} else {
					const error = (await response.json()) as { message: string };
					showMessage(error.message, 'error');
					sessionKeys = null;
				}
			} catch (err) {
				showMessage(err, 'error');
			}
		}, 300);
	}

	async function deleteSession() {
		if (!confirm('Are you sure you want to delete this session?')) {
			return;
		}

		try {
			const response = await fetch(`/api/${sessionKey}`, {
				method: 'DELETE',
				headers: {
					'Content-Type': 'application/json',
					'x-admin-token': adminToken
				}
			});

			if (response.ok) {
				showMessage('Session deleted successfully!', 'success');
				sessionKeys = sessionKeys.filter((key) => key !== sessionKey);
				sessionKey = '';
				currentSession = null;
			} else {
				const error = (await response.json()) as { message: string };
				showMessage(error.message, 'error');
			}
		} catch (err) {
			showMessage(err, 'error');
		}
	}

	function showMessage(msg: string, type: 'success' | 'error') {
		message = msg;
		messageType = type;
		setTimeout(() => {
			message = '';
		}, 5000);
	}
</script>

<svelte:head>
	<title>ReVanced Vote</title>
</svelte:head>

<main>
	<header>
		<img alt="ReVanced logo" src="logo.svg" />
		<h1>ReVanced Vote</h1>
	</header>

	{#if message}
		<div class="message {messageType}">
			{message}
		</div>
	{/if}

	{#if !currentSession}
		<div class="section">
			<h2>Admin</h2>
			<input
				bind:value={adminToken}
				on:input={getSessionKeys}
				type="password"
				placeholder="Admin token"
				class="input"
			/>
		</div>

		{#if sessionKeys}
			<form class="section">
				<h2>Create session</h2>
				<input
					bind:value={newSession.topic}
					placeholder="Topic"
					class="input"
				/>
				<textarea
					bind:value={newSession.description}
					placeholder="Description"
					class="textarea"
				></textarea>
				<input
					bind:value={newSession.stake}
					type="number"
					step="0.01"
					placeholder="Stake"
					class="input"
				/>

				<input
					bind:value={newSession.roundDuration}
					type="number"
					step="1"
					placeholder="Round duration"
					class="input horizontal-flex-item"
				/>

				<h3>Participants</h3>
				<ul>
					{#each newSession.participants as participant}
						<li class="section section-inner participant">
							<input
								bind:value={participant.name}
								placeholder="Name"
								class="input"
							/>
							<input
								bind:value={participant.roleWeight}
								placeholder="Role weight"
								class="input"
								type="number"
								step="0.01"
								min="0.01"
							/>
							<input
								bind:value={participant.pppWeight}
								placeholder="PPP weight"
								class="input"
								type="number"
								step="0.01"
								min="0.01"
							/>
						</li>
					{/each}
				</ul>

				<div>
					<button on:click={addParticipant}>Add participant</button>
					{#if newSession.participants.length > 2}
						<button on:click={removeParticipant}>Remove</button>
					{/if}
					<button on:click={createSession}>Create session</button>
				</div>
			</form>
		{/if}
	{/if}

	{#if sessionKeys || !adminToken}
		{#if currentSession}
			<button on:click={() => (currentSession = currentParticipant = null)}>
				◀ Back to start
			</button>
		{/if}
		<form class="section">
			<h2>
				{#if currentSession}
					{currentSession.topic}
				{:else if sessionKeys}
					Select session
				{:else}
					View session
				{/if}
			</h2>
			{#if currentSession}
				<p class="description">
					{currentSession.description}
				</p>
				<p>
					<strong>Stake:</strong>
					{currentSession.stake - totalAllocatedShares}
				</p>
				<p>
					<strong>Status:</strong>
					{#if currentSession.participants.every((p) => p.)}
						Session ended.
					{:else}
						{#if currentSession.round == 0}
							Add your description
						{:else if currentSession.round == 1}
							Vote
						{:else}
							Confirm shares
						{/if}
						until it ends in
						<strong>{getTime(currentSession.roundDuration, now)}</strong>
					{/if}
				</p>

				<h3>Participants ({currentSession.participants.length})</h3>
				<ul>
					{#each currentSession.participants as participant}
						<li class="section section-inner">
							<h4>{participant.name}</h4>

							{#if participant.description}
								<p class="description">
									{participant.description}
								</p>
							{/if}

							{#if adminToken || participant.reasons}
								<p><strong>Share:</strong> {participant.share || 0}</p>
								{#if participant.reasons.length > 0}
									<strong>Reasons:</strong>
									<ul>
										{#each participant.reasons as reason}
											<li>{reason}</li>
										{/each}
									</ul>
								{/if}
							{:else if allDescriptionsSubmitted && currentParticipant}
								<div id="horizontal-flex">
									<input
										bind:value={participant.share}
										on:input={() => {
											participant.percentage =
												((participant.share || 0) / currentSession.stake) * 100;
										}}
										type="number"
										step="0.01"
										min="0"
										placeholder="Share"
										class="horizontal-flex-item"
									/>

									<input
										bind:value={participant.percentage}
										on:input={(e) => {
											const raw = parseFloat(
												(e.target as HTMLInputElement).value
											);
											const percentage = isNaN(raw) ? 0 : raw;
											participant.share =
												(currentSession.stake * percentage) / 100;
										}}
										type="number"
										step="0.01"
										min="0"
										placeholder="Percentage"
										class="horizontal-flex-item"
									/>
								</div>
								<textarea bind:value={participant.reason} placeholder="Reason"
								></textarea>
							{:else if participant.voted}
								<p><strong>Voted:</strong> Yes</p>
							{/if}
							{#if currentSession.confirmTime != currentSession.startTime && !currentParticipant && (adminToken || !participant.description || (allDescriptionsSubmitted && !participant.voted))}
								<button on:click={() => selectParticipant(participant)}>
									This is me
								</button>
							{/if}
							{#if currentParticipant && currentParticipant.id == participant.id && (adminToken || !participant.description)}
								<textarea
									bind:value={currentParticipant.description}
									placeholder="Description"
									class="input"
								></textarea>
								<button
									on:click={() => {
										currentParticipant = {
											...currentParticipant,
											description: currentParticipant.description
												? currentParticipant.description
												: null
										};
										updateCurrentParticipant();
									}}>Submit</button
								>
							{/if}
						</li>
					{/each}
				</ul>
				{#if currentParticipant?.reasons}
					{#if !adminToken}
						<button
							on:click={() => {
								currentParticipant = {
									id: currentParticipant.id,
									confirmed: true
								};

								updateCurrentParticipant();
							}}>Confirm shares</button
						>
					{/if}
				{:else if currentParticipant && allDescriptionsSubmitted}
					{#if totalAllocatedShares == currentSession.stake}
						<button on:click={submitVote}>Submit vote</button>
					{:else}
						<p>
							Total allocated shares must equal the stake to submit the vote.
						</p>
						<button on:click={distributeEqually}>Distribute equally</button>
					{/if}
				{/if}
			{:else if sessionKeys}
				{#if sessionKeys.length > 0}
					<ul>
						{#each sessionKeys as key}
							<li>
								{key}
								<button on:click={() => (sessionKey = key) && viewSession()}
									>View</button
								>
								{#if sessionKeys}
									<button on:click={() => (sessionKey = key) && deleteSession()}
										>Delete</button
									>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p>No sessions available. Create a session first.</p>
				{/if}
			{:else}
				<input
					bind:value={sessionKey}
					placeholder="Session key"
					class="input"
				/>
				{#if sessionKey}
					<button on:click={viewSession}>View</button>
				{/if}
			{/if}
		</form>
	{/if}
</main>

<style lang="scss">
	:root {
		background: rgb(26, 25, 31);
		color: rgb(172, 193, 210);
		font-family: sans-serif;
	}

	ul {
		display: flex;
		gap: 1rem;
		flex-direction: column;
		padding: 0;
		margin: 0;
		list-style: none;
	}

	h1 {
		color: rgb(224, 242, 255);
	}

	h2,
	h3 {
		&:after {
			content: '';
			display: block;
			width: 100%;
			height: 1px;
			background: rgb(55, 62, 78);
			margin-top: 1rem;
		}
	}

	h2 {
		margin-top: 0;
	}
	h2,
	h3,
	h4 {
		color: rgb(224, 242, 255);
	}
	h4 {
		font-size: 1.1rem;
		margin: 0;
	}

	header {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-wrap: wrap;
		gap: 1rem;

		img {
			max-height: 5rem;
		}

		h1 {
			text-align: center;
		}
	}

	main {
		margin: 0 auto;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	@media (min-width: 600px) {
		main {
			max-width: 800px;
		}
	}

	.description {
		white-space: pre-line;
	}

	textarea {
		min-height: 2rem;
		font-family: sans-serif;
		resize: vertical;
	}

	input,
	textarea {
		padding: 1rem;
		border-radius: 12px;
		border: 1px solid rgb(55, 62, 78);
		background-color: transparent;
		color: rgb(175, 211, 244);

		&:focus {
			outline: 1px solid rgb(158, 213, 255);
		}

		&::placeholder {
			color: rgb(172, 193, 210);
		}
	}

	#horizontal-flex {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
		align-items: center;

		.horizontal-flex-item {
			flex: 1;
		}
	}

	button {
		border-radius: 100px;
		width: min-content;
		font-weight: bold;
		white-space: nowrap;
		background: transparent;
		color: rgb(158, 213, 255);
		border: none;
		padding: 16px 16px;
		cursor: pointer;

		&:hover {
			filter: brightness(95%);
		}
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 2rem;
		background: rgb(31, 31, 38);

		border-radius: 1rem;

		.section-inner {
			padding: 0.5rem;
		}
	}

	.participant {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	p {
		margin: 0;
	}

	.message {
		padding: 1rem;
		border-radius: 4px;
		margin-bottom: 1rem;
	}

	.success {
		background-color: #d4edda;
		border: 1px solid #c3e6cb;
		color: #155724;
	}

	.error {
		background-color: #f8d7da;
		border: 1px solid #f5c6cb;
		color: #721c24;
	}
</style>
