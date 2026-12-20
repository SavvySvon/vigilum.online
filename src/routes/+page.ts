import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ url }) => {
	switch (url.searchParams.get('module')) {
		case 'quick':
			return redirect(308, resolve('/quick'));
		case 'system':
		case 'combined':
			return redirect(308, resolve('/combined'));
		case 'cpu':
			return redirect(308, resolve('/cpu'));
		case 'gpu':
			return redirect(308, resolve('/gpu'));
		case 'ram':
			return redirect(308, resolve('/ram'));
	}
};
