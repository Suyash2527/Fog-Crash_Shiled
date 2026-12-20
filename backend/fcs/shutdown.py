"""Scheduled self-shutdown: stop every paid Fog Crash Shield resource at a fixed date.

Order matters: the Amplify app is not in the stack, and CloudFormation cannot delete a
non-empty bucket, so both are handled first; then the whole stack is deleted.
Clients are passed in so tests can use fakes."""
from __future__ import annotations

AMPLIFY_APP_NAME = "fcs-web"
# The only resources that bill by the hour. Deleted directly first so spending stops even if
# the stack delete later gets stuck on some other resource.
STREAMS = ("fcs-cars", "fcs-hazards")


def find_amplify_apps(amplify, name: str = AMPLIFY_APP_NAME) -> list[str]:
    ids, token = [], None
    while True:
        page = amplify.list_apps(**({"nextToken": token} if token else {}))
        ids += [a["appId"] for a in page.get("apps", []) if a.get("name") == name]
        token = page.get("nextToken")
        if not token:
            return ids


def empty_bucket(s3, bucket: str) -> int:
    deleted, token = 0, None
    while True:
        page = s3.list_objects_v2(Bucket=bucket, **({"ContinuationToken": token} if token else {}))
        keys = [{"Key": o["Key"]} for o in page.get("Contents", [])]
        if keys:
            s3.delete_objects(Bucket=bucket, Delete={"Objects": keys, "Quiet": True})
            deleted += len(keys)
        token = page.get("NextContinuationToken")
        if not page.get("IsTruncated") or not token:
            return deleted


def delete_streams(kinesis, names=STREAMS) -> list[str]:
    gone = []
    for name in names:
        try:
            kinesis.delete_stream(StreamName=name, EnforceConsumerDeletion=True)
            gone.append(name)
        except Exception as e:  # already gone is fine; anything else is left for the stack delete
            if "ResourceNotFound" not in type(e).__name__ + str(e):
                raise
    return gone


def run(clients: dict, stack: str, bucket: str, dry_run: bool = False) -> dict:
    """Delete the Amplify app(s) and Kinesis streams, empty the audio bucket, then delete the stack.
    dry_run only lists what would go."""
    report: dict = {"stack": stack, "dry_run": dry_run}
    apps = find_amplify_apps(clients["amplify"])
    report["amplify_apps"] = apps
    if dry_run:
        return report
    for app_id in apps:
        clients["amplify"].delete_app(appId=app_id)
    report["streams_deleted"] = delete_streams(clients["kinesis"])
    report["objects_deleted"] = empty_bucket(clients["s3"], bucket)
    clients["cloudformation"].delete_stack(StackName=stack)
    report["stack_delete_started"] = True
    return report
