"""Work of the app that may take longer than it can let one call wait: on a busy Mac the cut-outs of a set, or sixty cards."""
from .asked import asked

MOST_ROUNDS = 6


def asked_in_rounds(tool, args, pictures):
    """The app goes on with what is not done when it has to answer, and gives it out when the same is asked once more."""
    for _ in range(MOST_ROUNDS):
        value, blocks = asked(tool, args, pictures)
        if not value.get('isOpen'):
            return value, blocks
    raise RuntimeError(f'cg.{tool} did not work: This Mac is so busy that it was not done in 20 minutes. The same call goes on from there; or ask for fewer at once.')
